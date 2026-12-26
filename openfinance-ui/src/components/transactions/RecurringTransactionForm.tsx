import { validationProps } from '@/utils/validation-props';
import { FieldError } from '@/components/ui/ValidatedForm';
import { FormFieldLinks } from '@/components/ui/FormFieldLinks';
import { FinanceForm } from '@/components/ui/FinanceForm';
import { useToday } from '@/hooks/useReportingCalendar';
import { FormSection } from '@/components/ui/FormSection';
import { OptionalDetails } from '@/components/ui/OptionalDetails';
import { useFormDraft } from '@/hooks/useFormDraft';
import { decimalField, decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { CURRENCY_CODE_PATTERN } from '@/utils/currency-code';
/**
 * RecurringTransactionForm Component
 * Task 12.2.9: Add recurring option to TransactionForm (standalone recurring form)
 *
 * Form for creating/editing recurring transactions with frequency and end date options
 */
import { useEffect, useMemo } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { NumberInput } from '@/components/ui/NumberInput';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { PayeeSelector } from '@/components/ui/PayeeSelector';
import { CurrencySelector } from '@/components/ui/CurrencySelector';
import { AccountSelector } from '@/components/ui/AccountSelector';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useAuthContext } from '@/context/AuthContext';
import { useActivePayees } from '@/hooks/usePayees';
import { useLatestExchangeRate } from '@/hooks/useCurrency';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { isValidDecimalString } from '@/utils/money';
import type {
  RecurringTransaction,
  RecurringTransactionRequest,
  RecurringFrequency,
} from '@/types/recurringTransaction';
import type { TransactionType, Category } from '@/types/transaction';
import type { Account } from '@/types/account';

const optionalNumber = z
  .preprocess(value => {
    if (value === '' || value === null || value === undefined) {
      return undefined;
    }
    if (typeof value === 'number' && Number.isNaN(value)) {
      return undefined;
    }
    return value;
  }, z.number().optional())
  .optional() as z.ZodType<number | undefined>;

// Static schema used only for TypeScript type inference
const _recurringTransactionSchemaShape = z.object({
  accountId: z.number(),
  toAccountId: optionalNumber,
  type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
  amount: z.string(),
  currency: z.string(),
  categoryId: optionalNumber,
  payee: z.string().optional(),
  description: z.string(),
  notes: z.string().optional(),
  frequency: z.enum(['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']),
  nextOccurrence: z.string(),
  endDate: z.string().optional(),
});

type RecurringTransactionFormData = z.infer<typeof _recurringTransactionSchemaShape>;

function createRecurringTransactionSchema(
  t: (key: string) => string,
  today: string,
  original?: RecurringTransaction | null
) {
  return z
    .object({
      accountId: z.number({ message: t('form.validation.accountRequired') }),
      toAccountId: optionalNumber,
      type: z.enum(['INCOME', 'EXPENSE', 'TRANSFER']),
      amount: z
        .string()
        .min(1, t('form.validation.amountInvalid'))
        .refine(isValidDecimalString, t('form.validation.amountInvalid'))
        .refine(v => Number(v) > 0, t('form.validation.amountPositive')),
      currency: z.string().regex(CURRENCY_CODE_PATTERN, t('form.validation.currencyLength')),
      categoryId: optionalNumber,
      payee: z.string().optional(),
      description: z
        .string()
        .min(1, t('form.validation.descriptionRequired'))
        .max(1000, t('form.validation.descriptionTooLong')),
      notes: z.string().max(2000, t('form.validation.notesTooLong')).optional(),
      frequency: z.enum(['DAILY', 'WEEKLY', 'BIWEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']),
      nextOccurrence: z.string().min(1, t('form.validation.nextOccurrenceRequired')),
      endDate: z.string().optional(),
    })
    .superRefine((data, ctx) => {
      if (data.type === 'TRANSFER' && !data.toAccountId) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('form.validation.toAccountRequired'),
          path: ['toAccountId'],
        });
      }
      const unchangedSchedule =
        original &&
        data.nextOccurrence === original.nextOccurrence &&
        (data.endDate || null) === (original.endDate || null) &&
        data.frequency === original.frequency;
      if (!unchangedSchedule && data.endDate && data.endDate < today) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('form.validation.endDatePast'),
          path: ['endDate'],
        });
      }
      if (
        !unchangedSchedule &&
        data.endDate &&
        data.nextOccurrence &&
        data.endDate < data.nextOccurrence
      ) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: t('form.validation.endDateAfterNext'),
          path: ['endDate'],
        });
      }
    });
}

interface RecurringTransactionFormProps {
  recurringTransaction?: RecurringTransaction | null;
  accounts: Account[];
  categories: Category[];
  onSubmit: (data: RecurringTransactionRequest) => void;
  onCancel: () => void;
  isSubmitting?: boolean;
  error?: string | null;
}

export function RecurringTransactionForm({
  recurringTransaction,
  accounts,
  categories,
  onSubmit,
  onCancel,
  isSubmitting,
  error,
}: RecurringTransactionFormProps) {
  const today = useToday();
  const isEditing = !!recurringTransaction;
  const { baseCurrency } = useAuthContext();
  const { t } = useTranslation('recurring');

  const schema = useMemo(
    () => createRecurringTransactionSchema(t, today, recurringTransaction),
    [t, today, recurringTransaction]
  );

  const transactionTypes: { value: TransactionType; label: string }[] = [
    { value: 'INCOME', label: t('filters.income') },
    { value: 'EXPENSE', label: t('filters.expense') },
    { value: 'TRANSFER', label: t('filters.transfer') },
  ];

  const frequencies: { value: RecurringFrequency; label: string }[] = [
    { value: 'DAILY', label: t('filters.daily') },
    { value: 'WEEKLY', label: t('filters.weekly') },
    { value: 'BIWEEKLY', label: t('filters.biweekly') },
    { value: 'MONTHLY', label: t('filters.monthly') },
    { value: 'QUARTERLY', label: t('filters.quarterly') },
    { value: 'YEARLY', label: t('filters.yearly') },
  ];

  const {
    register,
    handleSubmit,
    formState: { errors, dirtyFields, isDirty },
    watch,
    setValue,
    control,
  } = useForm<RecurringTransactionFormData>({
    shouldFocusError: false,
    resolver: zodResolver(schema) as any,
    defaultValues: recurringTransaction
      ? {
          accountId: recurringTransaction.accountId,
          toAccountId: recurringTransaction.toAccountId || undefined,
          type: recurringTransaction.type,
          amount: decimalField(recurringTransaction, 'amount'),
          currency: recurringTransaction.currency,
          categoryId: recurringTransaction.categoryId || undefined,
          payee: recurringTransaction.payee || undefined,
          description: recurringTransaction.description,
          notes: recurringTransaction.notes || '',
          frequency: recurringTransaction.frequency,
          nextOccurrence: recurringTransaction.nextOccurrence,
          endDate: recurringTransaction.endDate || '',
        }
      : {
          type: 'EXPENSE',
          currency: baseCurrency || DEFAULT_CURRENCY,
          frequency: 'MONTHLY',
          nextOccurrence: today,
          amount: '0',
          description: '',
          payee: undefined,
        },
  });

  const selectedType = watch('type');
  const selectedAccountId = watch('accountId');
  const amount = watch('amount');
  const currency = watch('currency');

  // Currency conversion for preview
  const { data: exchangeRate } = useLatestExchangeRate(
    currency || DEFAULT_CURRENCY,
    baseCurrency || DEFAULT_CURRENCY
  );
  const convertedAmount =
    amount && exchangeRate && currency !== baseCurrency
      ? new ExactDecimal(amount)
          .times(decimalValue(exchangeRate, 'rate') ?? exchangeRate.rate)
          .toFixed()
      : null;

  // Get payees for auto-fill logic
  const { data: payees = [] } = useActivePayees();

  // Get selected payee
  const selectedPayeeName = watch('payee');
  const selectedPayee = payees.find(p => p.name === selectedPayeeName);

  // Auto-fill category from payee when payee changes
  useEffect(() => {
    if (selectedPayee && selectedPayee.categoryId && !recurringTransaction) {
      if (!watch('categoryId')) {
        const category = categories.find(c => c.id === selectedPayee.categoryId);
        if (category) {
          setValue('categoryId', selectedPayee.categoryId);
        }
      }
    }
  }, [selectedPayee, selectedType, categories, setValue, recurringTransaction]);

  // Set currency from selected account
  useEffect(() => {
    if (
      !recurringTransaction &&
      !dirtyFields.amount &&
      !dirtyFields.currency &&
      selectedAccountId
    ) {
      const account = accounts.find(a => a.id === selectedAccountId);
      if (account) {
        setValue('currency', account.currency);
      }
    }
  }, [
    selectedAccountId,
    accounts,
    setValue,
    recurringTransaction,
    dirtyFields.amount,
    dirtyFields.currency,
  ]);

  const cancelWithGuard = useFormDraft(isDirty, !!isSubmitting, onCancel);

  const handleFormSubmit = (data: RecurringTransactionFormData) => {
    onSubmit({
      accountId: data.accountId,
      toAccountId: data.type === 'TRANSFER' ? data.toAccountId || null : null,
      type: data.type,
      amount: data.amount.trim(),
      currency: data.currency,
      categoryId: data.type === 'TRANSFER' ? null : data.categoryId || null,
      payee: data.type === 'TRANSFER' ? null : data.payee || null,
      description: data.description,
      notes: data.notes || null,
      frequency: data.frequency,
      nextOccurrence: data.nextOccurrence,
      endDate: data.endDate || null,
    });
  };

  return (
    <FinanceForm
      onSubmit={handleSubmit(handleFormSubmit)}
      error={error}
      actions={
        <>
          <Button
            type="button"
            variant="secondary"
            onClick={cancelWithGuard}
            disabled={isSubmitting}
          >
            {t('form.cancel')}
          </Button>
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? t('form.saving') : isEditing ? t('form.update') : t('form.create')}
          </Button>
        </>
      }
    >
      <FormSection title={t('common:formLayout.recurringPayment')}>
        {/* Row 1: Type, Amount, Currency */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label htmlFor="type" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.type')} *
            </label>
            <select
              id="type"
              aria-required
              {...validationProps('type', errors.type?.message)}
              {...register('type')}
              className="w-full h-10 px-3 pr-8 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
            >
              {transactionTypes.map(type => (
                <option key={type.value} value={type.value}>
                  {type.label}
                </option>
              ))}
            </select>
            <FieldError id="type" message={errors.type?.message} />
          </div>

          <div>
            <label htmlFor="amount" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.amount')} *
            </label>
            <Controller
              name="amount"
              control={control}
              render={({ field }) => (
                <NumberInput
                  calculable
                  id="amount"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="0.00"
                  error={errors.amount?.message}
                  min="0"
                />
              )}
            />
            {convertedAmount !== null && (
              <p className="mt-1 text-xs text-text-secondary">
                {t('form.approx')}{' '}
                <ConvertedAmount
                  amount={convertedAmount}
                  currency={baseCurrency || DEFAULT_CURRENCY}
                  inline
                />{' '}
                ({t('form.inBaseCurrency')})
              </p>
            )}
          </div>

          <div>
            <label
              htmlFor="currency"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.currency')} *
            </label>
            <Controller
              name="currency"
              control={control}
              render={({ field }) => (
                <CurrencySelector
                  id="currency"
                  ref={field.ref}
                  aria-required
                  {...validationProps('currency', errors.currency?.message)}
                  value={field.value}
                  onValueChange={field.onChange}
                />
              )}
            />
            <FieldError id="currency" message={errors.currency?.message} />
          </div>
        </div>

        {/* Row 2: Account and To Account / Category */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="accountId"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {selectedType === 'TRANSFER' ? t('form.fromAccount') : t('form.account')} *
            </label>
            <Controller
              name="accountId"
              control={control}
              render={({ field }) => (
                <AccountSelector
                  id="accountId"
                  ref={field.ref}
                  aria-required
                  {...validationProps('accountId', errors.accountId?.message)}
                  value={field.value}
                  onValueChange={field.onChange}
                  placeholder={t('form.selectAccount')}
                  allowNone={false}
                />
              )}
            />
            <FieldError id="accountId" message={errors.accountId?.message} />
          </div>

          {selectedType === 'TRANSFER' ? (
            <div>
              <label
                htmlFor="toAccountId"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('form.toAccount')} *
              </label>
              <Controller
                name="toAccountId"
                control={control}
                render={({ field }) => (
                  <AccountSelector
                    id="toAccountId"
                    ref={field.ref}
                    aria-required
                    {...validationProps('toAccountId', errors.toAccountId?.message)}
                    value={field.value}
                    onValueChange={field.onChange}
                    placeholder={t('form.selectAccount')}
                    allowNone={false}
                  />
                )}
              />
              <FieldError id="toAccountId" message={errors.toAccountId?.message} />
            </div>
          ) : (
            <div>
              <label htmlFor="payee" className="block text-sm font-medium text-text-primary mb-1.5">
                {t('form.payee')}
              </label>
              <PayeeSelector
                id="payee"
                value={watch('payee')?.toString()}
                onValueChange={value =>
                  setValue('payee', value || undefined, { shouldDirty: true })
                }
                placeholder={t('form.payeePlaceholder')}
                allowNewPayee={true}
              />
            </div>
          )}
        </div>

        {/* Row 3: Description and Category */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="description"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.description')} *
            </label>
            <Input
              id="description"
              placeholder={t('form.descriptionPlaceholder')}
              {...register('description')}
              error={errors.description?.message}
            />
            <FormFieldLinks control={control} name="description" />
          </div>

          {selectedType !== 'TRANSFER' && (
            <div>
              <label
                htmlFor="categoryId"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('form.category')}
              </label>
              <CategorySelect
                id="categoryId"
                {...validationProps('categoryId', errors.categoryId?.message)}
                value={watch('categoryId')}
                onValueChange={value => setValue('categoryId', value, { shouldDirty: true })}
                placeholder={t('form.selectCategory')}
                allowNone={true}
                allowCreateInline
              />
              <FieldError id="categoryId" message={errors.categoryId?.message} />
            </div>
          )}
        </div>
      </FormSection>
      <FormSection title={t('common:formLayout.schedule')}>
        {/* Row 4: Frequency, Next Occurrence, End Date */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="frequency"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.frequency')} *
            </label>
            <select
              id="frequency"
              aria-required
              {...validationProps('frequency', errors.frequency?.message)}
              {...register('frequency')}
              className="w-full h-10 px-3 pr-8 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
            >
              {frequencies.map(freq => (
                <option key={freq.value} value={freq.value}>
                  {freq.label}
                </option>
              ))}
            </select>
            <FieldError id="frequency" message={errors.frequency?.message} />
          </div>

          <div>
            <label
              htmlFor="nextOccurrence"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.nextOccurrence')} *
            </label>
            <Controller
              name="nextOccurrence"
              control={control}
              render={({ field }) => (
                <DateInput
                  id="nextOccurrence"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.nextOccurrence?.message}
                />
              )}
            />
          </div>
        </div>
      </FormSection>
      <OptionalDetails
        title={t('common:formLayout.additionalDetails')}
        description={t('common:formLayout.recurringDetailsHint')}
        defaultOpen={!!(recurringTransaction?.notes || recurringTransaction?.endDate)}
        hasErrors={!!(errors.endDate || errors.notes)}
      >
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3 md:gap-x-4">
          <div>
            <label htmlFor="endDate" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.endDate')}
            </label>
            <Controller
              name="endDate"
              control={control}
              render={({ field }) => (
                <DateInput
                  id="endDate"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.endDate?.message}
                />
              )}
            />
          </div>
          {/* Notes */}
          <div className="md:col-span-2">
            <label htmlFor="notes" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.notes')}
            </label>
            <textarea
              id="notes"
              {...validationProps('notes', errors.notes?.message)}
              rows={2}
              {...register('notes')}
              className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150 resize-none"
              placeholder={t('form.notesPlaceholder')}
            />
            <FormFieldLinks control={control} name="notes" />
            <FieldError id="notes" message={errors.notes?.message} />
          </div>
        </div>
      </OptionalDetails>
    </FinanceForm>
  );
}
