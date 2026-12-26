import { validationProps } from '@/utils/validation-props';
import { FieldError } from '@/components/ui/ValidatedForm';
import { useFormDraft } from '@/hooks/useFormDraft';
import { FormFieldLinks } from '@/components/ui/FormFieldLinks';
import { FinanceForm } from '@/components/ui/FinanceForm';
import { useToday } from '@/hooks/useReportingCalendar';
import { FormSection } from '@/components/ui/FormSection';
import { OptionalDetails } from '@/components/ui/OptionalDetails';
import { decimalField } from '@/utils/exact-decimal';
/**
 * BudgetForm Component
 * TASK-8.2.8: Create BudgetForm component with validation
 *
 * Form for creating and editing budgets with Zod validation
 */
import { useEffect, useId, useMemo } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { NumberInput } from '@/components/ui/NumberInput';
import { CurrencySelector } from '@/components/ui/CurrencySelector';
import { CategorySelect } from '@/components/ui/CategorySelect';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { useAuthContext } from '@/context/AuthContext';
import Decimal from 'decimal.js';
import { isValidDecimalString } from '@/utils/money';
import { budgetPeriodEnd } from '@/utils/budget-dates';
import type { BudgetRequest, BudgetResponse, BudgetPeriod } from '@/types/budget';

const BUDGET_PERIODS: BudgetPeriod[] = ['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY'];

function createBudgetSchema(t: (key: string) => string) {
  return z
    .object({
      categoryId: z.number().min(1, t('validation.categoryRequired')),
      amount: z
        .string()
        .min(1, t('validation.amountInvalid'))
        .refine(isValidDecimalString, t('validation.amountInvalid'))
        .refine(
          v => isValidDecimalString(v) && new Decimal(v).gte('0.01'),
          t('validation.amountMinimum')
        ),
      currency: z
        .string()
        .trim()
        .regex(/^[A-Z]{3,10}$/, t('validation.currencyRequired')),
      period: z.enum(['WEEKLY', 'MONTHLY', 'QUARTERLY', 'YEARLY']),
      startDate: z.string().min(1, t('validation.startDateRequired')),
      endDate: z.string().min(1, t('validation.endDateRequired')),
      rollover: z.boolean(),
      recurring: z.boolean(),
      rolloverOverspending: z.boolean(),
      notes: z.string().max(500, t('validation.notesTooLong')).optional(),
    })
    .refine(
      data => {
        const start = new Date(data.startDate);
        const end = new Date(data.endDate);
        // Both endpoints are inclusive; a one-day allowance is valid.
        return end.getTime() >= start.getTime();
      },
      { message: t('validation.endDateAfterStart'), path: ['endDate'] }
    );
}

type BudgetFormData = z.infer<ReturnType<typeof createBudgetSchema>>;

interface BudgetFormProps {
  budget?: BudgetResponse;
  onSubmit: (data: BudgetRequest) => void;
  onCancel: () => void;
  isLoading?: boolean;
  saveDisabled?: boolean;
  serverError?: string | null;
  serverFieldErrors?: Record<string, string>;
}

export function BudgetForm({
  budget,
  onSubmit,
  onCancel,
  isLoading,
  saveDisabled,
  serverError,
  serverFieldErrors,
}: BudgetFormProps) {
  const today = useToday();
  const isEditing = !!budget;
  const { baseCurrency } = useAuthContext();
  const { t } = useTranslation('budgets');
  const renewalHelpId = useId();

  const budgetSchema = useMemo(() => createBudgetSchema(t), [t]);

  const {
    register,
    handleSubmit,
    control,
    watch,
    setValue,
    setError,
    formState: { errors, isDirty },
  } = useForm<BudgetFormData>({
    shouldFocusError: false,
    resolver: zodResolver(budgetSchema),
    reValidateMode: 'onChange',
    // The parent keys each editor by ID. Refreshes must not replace an in-progress draft.
    defaultValues: budget
      ? {
          categoryId: budget.categoryId,
          amount: decimalField(budget, 'amount'),
          currency: budget.currency,
          period: budget.period,
          startDate: budget.startDate,
          endDate: budget.endDate,
          rollover: budget.rollover,
          recurring: budget.recurring ?? true,
          rolloverOverspending: budget.rolloverOverspending ?? false,
          notes: budget.notes || '',
        }
      : {
          categoryId: 0,
          amount: '0',
          currency: baseCurrency,
          period: 'MONTHLY',
          startDate: today,
          endDate: budgetPeriodEnd(today, 'MONTHLY') ?? '',
          rollover: false,
          recurring: true,
          rolloverOverspending: false,
          notes: '',
        },
  });

  useEffect(() => {
    const fields = new Set([
      'categoryId',
      'amount',
      'currency',
      'period',
      'startDate',
      'endDate',
      'rollover',
      'recurring',
      'rolloverOverspending',
      'notes',
    ]);
    for (const [field, message] of Object.entries(serverFieldErrors ?? {})) {
      if (fields.has(field)) setError(field as keyof BudgetFormData, { type: 'server', message });
    }
  }, [serverFieldErrors, setError]);

  const watchedPeriod = watch('period');
  const watchedStartDate = watch('startDate');

  // Auto-compute end date from start date + period (only for new budgets)
  useEffect(() => {
    if (isEditing || !watchedStartDate) return;
    const endDate = budgetPeriodEnd(watchedStartDate, watchedPeriod);
    if (endDate) setValue('endDate', endDate, { shouldValidate: true });
  }, [watchedPeriod, watchedStartDate, isEditing, setValue]);

  const cancel = useFormDraft(isDirty, !!isLoading, onCancel);
  const handleFormSubmit = handleSubmit((data: BudgetFormData) => {
    onSubmit({
      categoryId: data.categoryId,
      amount: data.amount.trim(),
      currency: data.currency,
      period: data.period,
      startDate: data.startDate,
      endDate: data.endDate,
      rollover: data.rollover,
      recurring: data.recurring,
      rolloverOverspending: data.rolloverOverspending,
      notes: data.notes ?? '',
    });
  });

  return (
    <FinanceForm
      onSubmit={handleFormSubmit}
      error={serverError}
      actions={
        <>
          <Button variant="ghost" type="button" onClick={cancel} disabled={isLoading}>
            {t('form.cancel')}
          </Button>
          <Button variant="primary" type="submit" isLoading={isLoading} disabled={saveDisabled}>
            {isEditing ? t('form.updateBudget') : t('form.createBudget')}
          </Button>
        </>
      }
    >
      <FormSection title={t('common:formLayout.budgetPlan')}>
        {/* Row 1: Category and Period */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Category */}
          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <label htmlFor="categoryId" className="text-sm font-medium text-text-primary">
                {t('form.category')} *
              </label>
              <HelpTooltip text={t('form.netSpendingHelp')} className="shrink-0" />
            </div>
            <Controller
              name="categoryId"
              control={control}
              render={({ field }) => (
                <CategorySelect
                  id="categoryId"
                  ref={field.ref}
                  aria-required
                  {...validationProps('categoryId', errors.categoryId?.message)}
                  autoFocus
                  value={field.value || undefined}
                  onValueChange={value => field.onChange(value ?? 0)}
                  placeholder={t('form.categoryPlaceholder')}
                  searchPlaceholder={t('form.categorySearchPlaceholder')}
                  allowNone={false}
                  className="w-full"
                />
              )}
            />
            <FieldError id="categoryId" message={errors.categoryId?.message} />
          </div>

          {/* Period */}
          <div>
            <label htmlFor="period" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.budgetPeriod')} *
            </label>
            <select
              id="period"
              aria-required
              {...validationProps('period', errors.period?.message)}
              {...register('period')}
              className="w-full h-10 px-3 pr-8 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
            >
              {BUDGET_PERIODS.map(period => (
                <option key={period} value={period}>
                  {t(`form.periods.${period}`)}
                </option>
              ))}
            </select>
            <FieldError id="period" message={errors.period?.message} />
          </div>
        </div>

        {/* Row 2: Amount and Currency */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Amount */}
          <div>
            <label htmlFor="amount" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.budgetAmount')} *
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
          </div>

          {/* Currency */}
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
                  placeholder={t('form.currency')}
                  className="w-full"
                />
              )}
            />
            <FieldError id="currency" message={errors.currency?.message} />
          </div>
        </div>
      </FormSection>
      <FormSection title={t('common:formLayout.budgetDates')}>
        {/* Row 3: Date Range and Rollover */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="startDate"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.startDate')} *
            </label>
            <Controller
              name="startDate"
              control={control}
              render={({ field }) => (
                <DateInput
                  id="startDate"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.startDate?.message}
                />
              )}
            />
          </div>
          <div>
            <label htmlFor="endDate" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.endDate')} *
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
        </div>

        <div className="flex items-center gap-1.5">
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" aria-describedby={renewalHelpId} {...register('recurring')} />
            {t('form.renewAllowance')}
          </label>
          <HelpTooltip
            text={watch('recurring') ? t('form.renewAllowanceHelp') : t('form.singleAllowanceHelp')}
            descriptionId={renewalHelpId}
          />
        </div>
      </FormSection>
      <OptionalDetails
        title={t('common:formLayout.additionalDetails')}
        description={t('common:formLayout.budgetDetailsHint')}
        defaultOpen={!!(budget?.rollover || budget?.notes)}
        hasErrors={!!errors.notes}
      >
        {/* Rollover checkbox */}
        <label className="flex items-center gap-2 text-sm text-text-primary">
          <input id="rollover" type="checkbox" {...register('rollover')} />
          {t('form.rollover')}
        </label>

        {watch('rollover') && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" {...register('rolloverOverspending')} />
            {t('form.carryOverspending')}
          </label>
        )}

        {/* Notes */}
        <div>
          <label htmlFor="notes" className="block text-sm font-medium text-text-primary mb-1.5">
            {t('form.notes')}
          </label>
          <textarea
            id="notes"
            {...validationProps('notes', errors.notes?.message)}
            {...register('notes')}
            rows={3}
            placeholder={t('form.notesPlaceholder')}
            className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-text-primary placeholder:text-text-muted text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150 resize-none"
          />
          <FormFieldLinks control={control} name="notes" />
          <FieldError id="notes" message={errors.notes?.message} />
        </div>
      </OptionalDetails>
    </FinanceForm>
  );
}
