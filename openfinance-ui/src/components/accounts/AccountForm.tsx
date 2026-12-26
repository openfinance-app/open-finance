import { validationProps } from '@/utils/validation-props';
import { FieldError } from '@/components/ui/ValidatedForm';
import { FormFieldLinks } from '@/components/ui/FormFieldLinks';
import { FinanceForm } from '@/components/ui/FinanceForm';
import { useToday } from '@/hooks/useReportingCalendar';
import { FormSection } from '@/components/ui/FormSection';
import { OptionalDetails } from '@/components/ui/OptionalDetails';
import { ExactDecimal, decimalValue, decimalField, equalDecimals } from '@/utils/exact-decimal';
import { useFormDraft } from '@/hooks/useFormDraft';
import { CURRENCY_CODE_PATTERN } from '@/utils/currency-code';
import { formatDecimal } from '@/utils/format';
/**
 * AccountForm Component
 * Task 2.2.10: Create AccountForm component with validation
 * Task 6.2.15: Updated to use CurrencySelector component
 * Task 6.3.13: Updated to use baseCurrency from AuthContext
 * Task 2.5.11: Updated to use InstitutionSelector component
 * UX Improvement: Better interest calculation section with live preview
 * i18n: All labels & messages translated via useTranslation
 *
 * Form for creating and editing accounts with Zod validation
 */
import { useMemo } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { TrendingUp, Shield, Percent, CalendarDays } from 'lucide-react';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { CurrencySelector } from '@/components/ui/CurrencySelector';
import { InstitutionSelector } from '@/components/ui/InstitutionSelector';
import { Switch } from '@/components/ui/Switch';
import { DateInput } from '@/components/ui/DateInput';
import { NumberInput } from '@/components/ui/NumberInput';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { ExchangeRateInline } from '@/components/ui/ExchangeRateDisplay';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useAuthContext } from '@/context/AuthContext';
import { useLatestExchangeRate } from '@/hooks/useCurrency';
import { useInterestPreview } from '@/hooks/useInterestPreview';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { isValidDecimalString, percentage } from '@/utils/money';
import {
  ACCOUNT_TYPES,
  type Account,
  type AccountRequest,
  type AccountType,
  type InterestPeriod,
} from '@/types/account';

const INTEREST_PERIODS: InterestPeriod[] = [
  'DAILY',
  'MONTHLY',
  'QUARTERLY',
  'HALF_YEARLY',
  'ANNUAL',
];

type AccountFormData = {
  name: string;
  accountNumber?: string;
  type: AccountType;
  currency: string;
  /** Raw decimal string as entered by the user — preserved exactly through submission. */
  initialBalance: string;
  description?: string;
  /** ISO date (yyyy-MM-dd) when the account was opened. */
  openingDate?: string;
  institutionId?: string;
  isInterestEnabled?: boolean;
  interestPeriod?: InterestPeriod;
  interestRate?: string;
  taxRate?: string;
};

interface AccountFormProps {
  account?: Account;
  onSubmit: (data: AccountRequest) => void;
  onCancel: () => void;
  serverError?: string | null;
  isLoading?: boolean;
  existingAccountNames?: string[];
}

export function AccountForm({
  account,
  onSubmit,
  onCancel,
  serverError,
  isLoading,
  existingAccountNames = [],
}: AccountFormProps) {
  const today = useToday();
  const isEditing = !!account;
  const { baseCurrency } = useAuthContext();
  const { t } = useTranslation('accounts');

  const accountSchema = useMemo(
    () =>
      z
        .object({
          name: z
            .string()
            .min(1, t('validation.nameRequired'))
            .max(255, t('validation.nameTooLong')),
          accountNumber: z.string().max(50, t('validation.accountNumberTooLong')).optional(),
          type: z.enum(ACCOUNT_TYPES),
          currency: z.string().regex(CURRENCY_CODE_PATTERN),
          initialBalance: z
            .string()
            .min(1, t('validation.balanceInvalid'))
            .refine(isValidDecimalString, t('validation.balanceInvalid')),
          description: z.string().max(500, t('validation.descriptionTooLong')).optional(),
          openingDate: z.string().optional(),
          institutionId: z.string().optional(),
          isInterestEnabled: z.boolean().optional(),
          interestPeriod: z
            .enum(['ANNUAL', 'HALF_YEARLY', 'QUARTERLY', 'MONTHLY', 'DAILY'])
            .optional(),
          interestRate: z
            .string()
            .refine(
              v => isValidDecimalString(v) && Number(v) >= 0,
              t('validation.interestRateMustBePositive')
            )
            .optional(),
          taxRate: z
            .string()
            .refine(
              v => isValidDecimalString(v) && Number(v) >= 0,
              t('validation.taxRateMustBePositive')
            )
            .refine(v => Number(v) <= 100, t('validation.taxRateMax'))
            .optional(),
        })
        .superRefine((data, ctx) => {
          const nameLower = data.name.trim().toLowerCase();
          if (existingAccountNames.some(n => n.trim().toLowerCase() === nameLower)) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              message: t('validation.duplicateName'),
              path: ['name'],
            });
          }
        }),
    [t, existingAccountNames]
  );

  const {
    register,
    handleSubmit,
    control,
    watch,
    formState: { errors, dirtyFields, isDirty },
  } = useForm<AccountFormData>({
    shouldFocusError: false,
    resolver: zodResolver(accountSchema) as any,
    mode: 'onChange',
    defaultValues: account
      ? {
          name: account.name,
          accountNumber: account.accountNumber || '',
          type: account.type,
          currency: account.currency,
          initialBalance: decimalField(
            account,
            account.ownBalance == null ? 'balance' : 'ownBalance'
          ),
          description: account.description || '',
          openingDate: account.openingDate || today,
          institutionId: account.institution?.id?.toString() || '',
          isInterestEnabled: account.isInterestEnabled || false,
          interestPeriod: account.interestPeriod || 'ANNUAL',
          interestRate: '0',
          taxRate: '0',
        }
      : {
          name: '',
          accountNumber: '',
          type: 'CHECKING',
          currency: baseCurrency || DEFAULT_CURRENCY,
          initialBalance: '0',
          description: '',
          openingDate: today,
          institutionId: '',
          isInterestEnabled: false,
          interestPeriod: 'ANNUAL',
          interestRate: '0',
          taxRate: '0',
        },
  });

  const selectedCurrency = watch('currency');
  const balanceCurrency = account?.currency ?? selectedCurrency;
  const initialBalance = watch('initialBalance');
  const isInterestEnabled = watch('isInterestEnabled');
  const interestRate = watch('interestRate') ?? '0';
  const taxRate = watch('taxRate') ?? '0';
  const openingDate = watch('openingDate') || today;
  const interestPeriod = watch('interestPeriod') ?? 'ANNUAL';

  const { data: exchangeRate } = useLatestExchangeRate(
    balanceCurrency,
    baseCurrency,
    balanceCurrency !== baseCurrency ? 1 : 0
  );

  const initialBalanceNumeric = Number(initialBalance || 0);

  const convertedAmount =
    balanceCurrency && balanceCurrency !== baseCurrency && exchangeRate && initialBalance
      ? new ExactDecimal(initialBalance).times(decimalValue(exchangeRate, 'rate')!).toFixed()
      : undefined;

  const previewEnabled =
    !!isInterestEnabled &&
    !isEditing &&
    isValidDecimalString(initialBalance) &&
    Number(initialBalance) > 0 &&
    isValidDecimalString(interestRate) &&
    Number(interestRate) > 0 &&
    isValidDecimalString(taxRate) &&
    Number(taxRate) >= 0 &&
    Number(taxRate) <= 100;
  const { data: interestPreview, isError: previewError } = useInterestPreview(
    {
      balance: initialBalance,
      rate: interestRate,
      taxRate,
      openingDate,
      interestPeriod,
      currency: balanceCurrency,
    },
    previewEnabled
  );

  const cancelWithGuard = useFormDraft(isDirty, !!isLoading, onCancel);

  const handleFormSubmit = handleSubmit((data: AccountFormData) => {
    onSubmit({
      name: data.name,
      accountNumber: data.accountNumber || '',
      type: data.type,
      currency: data.currency,
      initialBalance: data.initialBalance.trim(),
      ...(account && {
        adjustBalance:
          !!dirtyFields.initialBalance &&
          !equalDecimals(
            data.initialBalance,
            decimalField(account, account.ownBalance == null ? 'balance' : 'ownBalance')
          ),
      }),
      balanceCurrency: account?.currency ?? data.currency,
      description: data.description || '',
      openingDate: data.openingDate || undefined,
      institutionId: data.institutionId ? parseInt(data.institutionId, 10) : null,
      isInterestEnabled: data.isInterestEnabled,
      interestPeriod: data.interestPeriod,
      interestRate: data.interestRate,
      taxRate: data.taxRate,
    });
  });

  return (
    <FinanceForm
      onSubmit={handleFormSubmit}
      error={serverError}
      actions={
        <>
          <Button variant="ghost" type="button" onClick={cancelWithGuard} disabled={isLoading}>
            {t('form.cancel')}
          </Button>
          <Button variant="primary" type="submit" isLoading={isLoading}>
            {isEditing ? t('form.updateAccount') : t('form.createAccount')}
          </Button>
        </>
      }
    >
      <FormSection title={t('common:formLayout.accountIdentity')}>
        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-3 sm:gap-x-4">
          <div>
            <label htmlFor="name" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.accountName')} *
            </label>
            <Input
              id="name"
              {...register('name')}
              placeholder={t('form.accountNamePlaceholder')}
              error={errors.name?.message}
            />
          </div>
          <div>
            <label htmlFor="type" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.accountType')} *
            </label>
            <select
              id="type"
              aria-required
              {...validationProps('type', errors.type?.message)}
              {...register('type')}
              className="w-full h-10 px-3 pr-8 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
            >
              {ACCOUNT_TYPES.map(type => (
                <option key={type} value={type}>
                  {t(`form.types.${type}`)}
                </option>
              ))}
            </select>
            <FieldError id="type" message={errors.type?.message} />
          </div>
        </div>
        {/* Institution */}
        <div>
          <label
            htmlFor="institution"
            className="block text-sm font-medium text-text-primary mb-1.5"
          >
            {t('form.institution')}
          </label>
          <Controller
            name="institutionId"
            control={control}
            render={({ field }) => (
              <InstitutionSelector
                id="institution"
                value={field.value}
                onValueChange={value => field.onChange(value ?? '')}
                placeholder={t('form.selectBank')}
                className="w-full"
              />
            )}
          />
        </div>
      </FormSection>
      <FormSection title={t('common:formLayout.accountBalance')}>
        {/* Currency + Balance in a row */}
        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-3 sm:gap-x-4">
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
            {selectedCurrency && selectedCurrency !== baseCurrency && (
              <div className="mt-1.5">
                <ExchangeRateInline from={selectedCurrency} to={baseCurrency} />
              </div>
            )}
          </div>
          <div>
            <label
              htmlFor="initialBalance"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {isEditing ? t('form.currentBalance') : t('form.initialBalance')} (
              {account?.currency ?? selectedCurrency}) *
            </label>
            <Controller
              name="initialBalance"
              control={control}
              render={({ field }) => (
                <NumberInput
                  calculable
                  id="initialBalance"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="0.00"
                  error={errors.initialBalance?.message}
                />
              )}
            />
            {convertedAmount !== undefined && (
              <p className="text-xs text-text-secondary mt-1">
                ≈ <ConvertedAmount amount={convertedAmount} currency={baseCurrency} inline />
              </p>
            )}
          </div>
        </div>
      </FormSection>
      <OptionalDetails
        title={t('common:formLayout.additionalDetails')}
        description={t('common:formLayout.accountDetailsHint')}
        defaultOpen={!!(account?.accountNumber || account?.description)}
        hasErrors={!!(errors.accountNumber || errors.openingDate || errors.description)}
      >
        <div className="grid grid-cols-1 min-[480px]:grid-cols-2 gap-3 sm:gap-x-4">
          <div>
            <div className="flex items-center gap-1 mb-1.5">
              <label
                htmlFor="accountNumber"
                className="block text-sm font-medium text-text-primary"
              >
                {t('form.accountNumber')}
              </label>
              <HelpTooltip text={t('form.accountNumberHint')} side="right" />
            </div>
            <Input
              id="accountNumber"
              {...register('accountNumber')}
              placeholder={t('form.accountNumberPlaceholder')}
              error={errors.accountNumber?.message}
            />
          </div>
          <div>
            <div className="flex items-center gap-1 mb-1.5">
              <label htmlFor="openingDate" className="block text-sm font-medium text-text-primary">
                <span className="flex items-center gap-1">
                  <CalendarDays className="h-3.5 w-3.5" /> {t('form.openingDate')}
                </span>
              </label>
              <HelpTooltip text={t('form.openingDateHint')} side="right" />
            </div>
            <Controller
              name="openingDate"
              control={control}
              render={({ field }) => (
                <DateInput
                  id="openingDate"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  max={today}
                  error={errors.openingDate?.message}
                />
              )}
            />
          </div>
        </div>
        {/* Description */}
        <div>
          <label
            htmlFor="description"
            className="block text-sm font-medium text-text-primary mb-1.5"
          >
            {t('form.description')}
          </label>
          <textarea
            id="description"
            {...validationProps('description', errors.description?.message)}
            {...register('description')}
            rows={2}
            placeholder={t('form.descriptionPlaceholder')}
            className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-text-primary placeholder:text-text-muted text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150 resize-none"
          />
          <FormFieldLinks control={control} name="description" />
          <FieldError id="description" message={errors.description?.message} />
        </div>
      </OptionalDetails>
      {/* Interest Settings */}
      <div className="rounded-xl border border-border overflow-hidden">
        {/* Toggle header */}
        <div className="flex items-center justify-between px-4 py-3 bg-surface-elevated">
          <div className="flex items-center gap-2">
            <TrendingUp className="h-4 w-4 text-primary" />
            <div>
              <div className="flex items-center gap-1">
                <label
                  htmlFor="isInterestEnabled"
                  className="text-sm font-medium text-text-primary"
                >
                  {t('form.interestCalculation')}
                </label>
                <HelpTooltip
                  text={isEditing ? t('form.interestEditHint') : t('form.interestCalculationHint')}
                  side="right"
                />
              </div>
            </div>
          </div>
          <Controller
            name="isInterestEnabled"
            control={control}
            render={({ field }) => (
              <Switch
                id="isInterestEnabled"
                checked={field.value}
                onCheckedChange={field.onChange}
              />
            )}
          />
        </div>

        {isInterestEnabled && !isEditing && (
          <div className="px-4 py-3 space-y-3 border-t border-border bg-surface/50">
            {/* Period + Rates in one compact row */}
            <div className="grid grid-cols-3 items-end gap-2 sm:gap-3">
              <div>
                <label
                  htmlFor="interestPeriod"
                  className="block text-xs font-medium text-text-secondary mb-1"
                >
                  <span className="flex items-center gap-1">
                    <CalendarDays className="hidden h-3 w-3 shrink-0 sm:block" />
                    {t('form.compounding')}
                  </span>
                </label>
                <select
                  id="interestPeriod"
                  {...validationProps('interestPeriod', errors.interestPeriod?.message)}
                  {...register('interestPeriod')}
                  className="w-full h-11 md:h-9 px-2 rounded-lg bg-surface border border-border text-text-primary text-sm focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent"
                >
                  {INTEREST_PERIODS.map(period => (
                    <option key={period} value={period}>
                      {t(`form.periods.${period}`)}
                    </option>
                  ))}
                </select>
                <FieldError id="interestPeriod" message={errors.interestPeriod?.message} />
              </div>
              <div>
                <label
                  htmlFor="interestRate"
                  className="block text-xs font-medium text-text-secondary mb-1"
                >
                  <span className="flex items-center gap-1">
                    <Percent className="hidden h-3 w-3 shrink-0 sm:block" />
                    {t('form.interestRate')}
                  </span>
                </label>
                <Controller
                  name="interestRate"
                  control={control}
                  render={({ field }) => (
                    <NumberInput
                      id="interestRate"
                      value={
                        field.value !== undefined && !Number.isNaN(field.value)
                          ? String(field.value)
                          : ''
                      }
                      onChange={val => field.onChange(val || '0')}
                      onBlur={field.onBlur}
                      placeholder="0.00"
                      error={errors.interestRate?.message}
                      min="0"
                      className="h-11 md:h-9"
                    />
                  )}
                />
              </div>
              <div>
                <label
                  htmlFor="taxRate"
                  className="block text-xs font-medium text-text-secondary mb-1"
                >
                  <span className="flex items-center gap-1">
                    <Shield className="hidden h-3 w-3 shrink-0 sm:block" />
                    {t('form.taxRate')}
                  </span>
                </label>
                <Controller
                  name="taxRate"
                  control={control}
                  render={({ field }) => (
                    <NumberInput
                      id="taxRate"
                      value={
                        field.value !== undefined && !Number.isNaN(field.value)
                          ? String(field.value)
                          : ''
                      }
                      onChange={val => field.onChange(val || '0')}
                      onBlur={field.onBlur}
                      placeholder="0.00"
                      error={errors.taxRate?.message}
                      min="0"
                      max="100"
                      className="h-11 md:h-9"
                    />
                  )}
                />
              </div>
            </div>

            {/* Live Calculation Preview */}
            {previewEnabled && interestPreview ? (
              <div className="rounded-lg bg-primary/5 border border-primary/20 p-3">
                <p className="text-xs font-semibold text-primary mb-2 flex items-center gap-1">
                  <TrendingUp className="h-3.5 w-3.5" />
                  {t('form.interestPreviewTitle', { year: Number(today.slice(0, 4)) })}
                  <HelpTooltip text={t('form.interestPreviewScope')} side="right" />
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="bg-surface rounded-lg p-2">
                    <p className="text-xs text-text-secondary mb-0.5">{t('form.grossInterest')}</p>
                    <p className="text-sm font-semibold font-mono text-success">
                      +
                      <ConvertedAmount
                        amount={
                          decimalValue(interestPreview, 'grossInterest') ??
                          interestPreview.grossInterest
                        }
                        currency={balanceCurrency}
                        inline
                      />
                    </p>
                  </div>
                  <div className="bg-surface rounded-lg p-2">
                    <p className="text-xs text-text-secondary mb-0.5">{t('form.taxDeduction')}</p>
                    <p className="text-sm font-semibold font-mono text-error">
                      -
                      <ConvertedAmount
                        amount={new ExactDecimal(
                          decimalValue(interestPreview, 'taxAmount') ?? interestPreview.taxAmount
                        )
                          .abs()
                          .toFixed()}
                        currency={balanceCurrency}
                        inline
                      />
                    </p>
                  </div>
                  <div className="bg-surface rounded-lg p-2 border border-primary/30">
                    <p className="text-xs text-text-secondary mb-0.5">{t('form.netEarnings')}</p>
                    <p className="text-sm font-bold font-mono text-primary">
                      +
                      <ConvertedAmount
                        amount={
                          decimalValue(interestPreview, 'netInterest') ??
                          interestPreview.netInterest
                        }
                        currency={balanceCurrency}
                        inline
                      />
                    </p>
                    {initialBalanceNumeric > 0 && (
                      <p className="text-xs font-medium text-primary/70 mt-0.5">
                        (
                        {formatDecimal(
                          percentage(interestPreview.netInterest, initialBalanceNumeric || 1),
                          2
                        )}
                        %)
                      </p>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <div className="rounded-lg bg-surface border border-border border-dashed p-2 text-center">
                <div className="flex items-center justify-center gap-1 text-xs text-text-muted">
                  <span>{t('form.interestPreviewTitle', { year: Number(today.slice(0, 4)) })}</span>
                  <HelpTooltip text={t('form.interestPreviewHint')} side="right" />
                  {previewEnabled && (
                    <span role={previewError ? 'alert' : 'status'}>
                      {t(
                        previewError ? 'form.interestPreviewError' : 'form.interestPreviewLoading'
                      )}
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </FinanceForm>
  );
}
