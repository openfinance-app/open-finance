import { validationProps } from '@/utils/validation-props';
import { FieldError } from '@/components/ui/ValidatedForm';
import { QueryError } from '@/components/ui/QueryError';
import { eligibleMortgageProperties } from '@/utils/mortgage-properties';
import { AssetPicker } from '@/components/ui/AssetPicker';
import { AccountPicker } from '@/components/ui/AccountPicker';
import { FormFieldLinks } from '@/components/ui/FormFieldLinks';
import { FinanceForm } from '@/components/ui/FinanceForm';
import { useToday } from '@/hooks/useReportingCalendar';
import { FormSection } from '@/components/ui/FormSection';
import { useFormDraft } from '@/hooks/useFormDraft';
import { useState } from 'react';
import { useAssets } from '@/hooks/useAssets';

import { OptionalDetails } from '@/components/ui/OptionalDetails';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { CURRENCY_CODE_PATTERN } from '@/utils/currency-code';
/**
 * LiabilityForm Component
 * Task 6.2.2: Create LiabilityForm component with validation
 * Task 6.2.15: Updated to use CurrencySelector component
 * Task 6.3.13: Updated to use baseCurrency from AuthContext
 *
 * Form for creating and editing liabilities with Zod validation
 */
import { useForm, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { Input } from '@/components/ui/Input';
import { DateInput } from '@/components/ui/DateInput';
import { NumberInput } from '@/components/ui/NumberInput';
import { Button } from '@/components/ui/Button';
import { CurrencySelector } from '@/components/ui/CurrencySelector';
import { InstitutionSelector } from '@/components/ui/InstitutionSelector';
import { ExchangeRateInline } from '@/components/ui/ExchangeRateDisplay';
import { useAuthContext } from '@/context/AuthContext';
import { getLiabilityTypeName } from '@/hooks/useLiabilities';
import { useAccounts } from '@/hooks/useAccounts';
import { useProperties } from '@/hooks/useRealEstate';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { isValidDecimalString } from '@/utils/money';
import type { Liability, LiabilityRequest, LiabilityType } from '@/types/liability';

const liabilityTypes: LiabilityType[] = [
  'MORTGAGE',
  'LOAN',
  'CREDIT_CARD',
  'STUDENT_LOAN',
  'AUTO_LOAN',
  'PERSONAL_LOAN',
  'OTHER',
];

const liabilitySchema = (tv: (key: string) => string) =>
  z
    .object({
      name: z
        .string()
        .min(1, tv('form.validation.nameRequired'))
        .max(255, tv('form.validation.nameTooLong')),
      type: z.enum([
        'MORTGAGE',
        'LOAN',
        'CREDIT_CARD',
        'STUDENT_LOAN',
        'AUTO_LOAN',
        'PERSONAL_LOAN',
        'OTHER',
      ]),
      principal: z
        .string()
        .min(1, tv('form.validation.principalInvalid'))
        .refine(isValidDecimalString, tv('form.validation.principalInvalid'))
        .refine(v => Number(v) >= 0, tv('form.validation.principalTooSmall')),
      currentBalance: z
        .string()
        .min(1, tv('form.validation.balanceInvalid'))
        .refine(isValidDecimalString, tv('form.validation.balanceInvalid'))
        .refine(v => Number(v) >= 0, tv('form.validation.balanceNonNegative')),
      interestRate: z
        .number()
        .min(0, tv('form.validation.interestRateNonNegative'))
        .max(100, tv('form.validation.interestRateMax'))
        .optional()
        .or(z.literal(0)),
      startDate: z
        .string()
        .min(1, tv('form.validation.startDateRequired'))
        .regex(/^\d{4}-\d{2}-\d{2}$/, tv('form.validation.invalidDateFormat')),
      endDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, tv('form.validation.invalidDateFormat'))
        .optional()
        .or(z.literal('')),
      amortizationStartDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, tv('form.validation.invalidDateFormat'))
        .optional()
        .or(z.literal('')),
      minimumPayment: z
        .string()
        .refine(v => v === '' || isValidDecimalString(v), tv('form.validation.paymentInvalid'))
        .refine(v => v === '' || Number(v) >= 0, tv('form.validation.paymentNonNegative'))
        .optional()
        .or(z.literal('')),
      currency: z.string().regex(CURRENCY_CODE_PATTERN, tv('form.validation.currencyCode')),
      notes: z.string().max(1000, tv('form.validation.notesTooLong')).optional().or(z.literal('')),
      institutionId: z.string().optional(),
      // Requirement 1.1: Insurance percentage (annual, 0–100%) and one-time/periodic additional fees
      insurancePercentage: z
        .number()
        .min(0, tv('form.validation.insuranceRateNonNegative'))
        .max(100, tv('form.validation.insuranceRateMax'))
        .optional()
        .or(z.literal(0)),
      additionalFees: z
        .string()
        .refine(v => v === '' || isValidDecimalString(v), tv('form.validation.feesInvalid'))
        .refine(v => v === '' || Number(v) >= 0, tv('form.validation.feesNonNegative'))
        .optional()
        .or(z.literal('')),
      realEstateId: z.number().optional(),
      financedAssetId: z.number().optional(),
      creditLimit: z
        .string()
        .refine(
          v => v === '' || (isValidDecimalString(v) && Number(v) >= 0),
          tv('form.validation.balanceNonNegative')
        )
        .optional(),
      previouslyFunded: z.boolean().optional(),
      representedByAccountId: z.string().optional(),
    })
    .refine(data => data.type === 'CREDIT_CARD' || Number(data.principal) > 0, {
      message: tv('form.validation.principalTooSmall'),
      path: ['principal'],
    })
    .refine(
      data => {
        if (!data.endDate || data.endDate === '') return true;
        return data.endDate >= data.startDate;
      },
      {
        message: tv('form.validation.endDateAfterStart'),
        path: ['endDate'],
      }
    )
    .refine(
      data =>
        !data.amortizationStartDate ||
        (data.amortizationStartDate >= data.startDate &&
          (!data.endDate || data.amortizationStartDate <= data.endDate)),
      {
        message: tv('form.validation.amortizationDateOrder'),
        path: ['amortizationStartDate'],
      }
    );

type LiabilityFormData = z.infer<ReturnType<typeof liabilitySchema>>;

interface LiabilityFormProps {
  liability?: Liability;
  initialType?: LiabilityType;
  initialCurrency?: string;
  showPropertyLink?: boolean;
  onSubmit: (data: LiabilityRequest) => void;
  onCancel: () => void;
  serverError?: string | null;
  isLoading: boolean;
}

export function LiabilityForm({
  liability,
  initialType = 'LOAN',
  initialCurrency,
  showPropertyLink = true,
  onSubmit,
  onCancel,
  serverError,
  isLoading,
}: LiabilityFormProps) {
  const today = useToday();
  const isEditing = !!liability;
  const [intent, setIntent] = useState<'existing' | 'new' | 'approved'>('existing');
  const assetsQuery = useAssets();
  const { data: assets = [] } = assetsQuery;
  const { t } = useTranslation('liabilities');
  // Get base currency from user settings (REQ-6.3)
  const { baseCurrency } = useAuthContext();
  // Real estate properties for mortgage linking (ISSUE-005)
  const propertiesQuery = useProperties();
  const { data: properties } = propertiesQuery;
  const accountsQuery = useAccounts();
  const { data: accounts } = accountsQuery;

  const {
    register,
    setValue,
    handleSubmit,
    control,
    watch,
    formState: { errors, isDirty },
  } = useForm<LiabilityFormData>({
    shouldFocusError: false,
    resolver: zodResolver(liabilitySchema(t)),
    defaultValues: liability
      ? {
          name: liability.name,
          type: liability.type,
          principal: decimalField(liability, 'principal'),
          currentBalance: decimalField(liability, 'currentBalance'),
          interestRate: liability.interestRate ?? undefined,
          startDate: liability.startDate,
          endDate: liability.endDate || '',
          amortizationStartDate: liability.amortizationStartDate || '',
          minimumPayment:
            liability.minimumPayment !== undefined && liability.minimumPayment !== null
              ? decimalField(liability, 'minimumPayment')
              : '',
          currency: liability.currency,
          notes: liability.notes || '',
          institutionId: liability.institution?.id?.toString() || '',
          insurancePercentage: liability.insurancePercentage || 0,
          additionalFees:
            liability.additionalFees !== undefined && liability.additionalFees !== null
              ? decimalField(liability, 'additionalFees')
              : '',
          realEstateId: liability.linkedPropertyId ?? undefined,
          creditLimit: liability.creditLimit == null ? '' : decimalField(liability, 'creditLimit'),
          previouslyFunded: liability.fundingStatus !== 'UNDRAWN',
          representedByAccountId: liability.representedByAccountId?.toString() ?? '',
        }
      : {
          name: '',
          type: initialType,
          principal: '0',
          currentBalance: '0',
          interestRate: undefined,
          startDate: today,
          endDate: '',
          amortizationStartDate: '',
          minimumPayment: '',
          currency: initialCurrency || baseCurrency || DEFAULT_CURRENCY,
          notes: '',
          institutionId: '',
          insurancePercentage: 0,
          additionalFees: '',
          realEstateId: undefined,
        },
  });

  const selectedCurrency = watch('currency');
  const selectedType = watch('type');

  const cancelWithGuard = useFormDraft(isDirty || intent !== 'existing', !!isLoading, onCancel);

  const handleFormSubmit = handleSubmit((data: LiabilityFormData) => {
    onSubmit({
      name: data.name,
      type: data.type,
      principal: data.principal.trim(),
      currentBalance:
        !isEditing && intent !== 'existing' && data.type !== 'CREDIT_CARD'
          ? '0'
          : data.currentBalance.trim(),
      interestRate: data.interestRate == null ? undefined : Number(data.interestRate),
      startDate: data.startDate,
      endDate: data.endDate && data.endDate !== '' ? data.endDate : undefined,
      amortizationStartDate: data.amortizationStartDate || undefined,
      minimumPayment:
        data.minimumPayment && data.minimumPayment !== '' && Number(data.minimumPayment) > 0
          ? data.minimumPayment.trim()
          : undefined,
      currency: data.currency,
      notes: data.notes && data.notes !== '' ? data.notes : undefined,
      institutionId:
        data.institutionId && data.institutionId !== '__none__' && data.institutionId !== ''
          ? Number(data.institutionId)
          : undefined,
      // Requirement 1.1: Pass insurance percentage and fees (omit if zero/unset)
      insurancePercentage:
        data.insurancePercentage && data.insurancePercentage > 0
          ? Number(data.insurancePercentage)
          : undefined,
      additionalFees:
        data.additionalFees && data.additionalFees !== '' && Number(data.additionalFees) > 0
          ? data.additionalFees.trim()
          : undefined,
      realEstateId: data.type === 'MORTGAGE' ? (data.realEstateId ?? null) : null,
      creditLimit:
        data.type === 'CREDIT_CARD' || liability?.type === data.type
          ? data.creditLimit || undefined
          : undefined,
      previouslyFunded: !isEditing && intent !== 'existing' ? false : data.previouslyFunded,
      financedAssetId: !isEditing && data.type !== 'MORTGAGE' ? data.financedAssetId : undefined,
      representedByAccountId:
        data.type === 'CREDIT_CARD' && data.representedByAccountId
          ? Number(data.representedByAccountId)
          : undefined,
    });
  });

  return (
    <FinanceForm
      onSubmit={handleFormSubmit}
      noValidate
      error={serverError}
      actions={
        <>
          <Button variant="ghost" type="button" onClick={cancelWithGuard} disabled={isLoading}>
            {t('form.cancel')}
          </Button>
          <Button variant="primary" type="submit" isLoading={isLoading}>
            {isEditing ? t('form.update') : t('form.create')}
          </Button>
        </>
      }
    >
      {!isEditing && watch('type') !== 'CREDIT_CARD' && (
        <div className="space-y-2 border-b border-border pb-4">
          <div className="flex items-center gap-1.5">
            <label htmlFor="loan-intent" className="text-sm font-medium">
              {t('form.intent')}
            </label>
            <HelpTooltip text={t(`form.intentHints.${intent}`)} className="shrink-0" />
          </div>
          <select
            id="loan-intent"
            autoFocus
            className="h-11 w-full rounded-lg border border-border bg-surface px-3 text-base md:h-10 md:text-sm"
            value={intent}
            onChange={event => {
              const next = event.target.value as typeof intent;
              setIntent(next);
              if (next !== 'existing') {
                setValue('currentBalance', '0');
                setValue('previouslyFunded', false);
              }
            }}
          >
            {(['existing', 'new', 'approved'] as const).map(key => (
              <option key={key} value={key}>
                {t(`form.intents.${key}`)}
              </option>
            ))}
          </select>
        </div>
      )}

      <FormSection title={t('common:formLayout.liabilityIdentity')}>
        {/* Top Row: Name and Type */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* Liability Name */}
          <div className="md:col-span-2">
            <label htmlFor="name" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.name')} *
            </label>
            <Input
              id="name"
              {...register('name')}
              placeholder={t('form.namePlaceholder')}
              error={errors.name?.message}
            />
          </div>

          {/* Liability Type */}
          <div>
            <div className="mb-1.5 flex items-center gap-2">
              <label htmlFor="type" className="text-sm font-medium text-text-primary">
                {t('form.type')} *
              </label>
              <HelpTooltip text={t('form.intro')} />
            </div>
            <select
              id="type"
              aria-required
              {...validationProps('type', errors.type?.message)}
              {...register('type')}
              className="w-full h-10 px-3 pr-8 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150"
            >
              {liabilityTypes.map(type => (
                <option key={type} value={type}>
                  {getLiabilityTypeName(type)}
                </option>
              ))}
            </select>
            <FieldError id="type" message={errors.type?.message} />
          </div>
        </div>

        {watch('type') === 'CREDIT_CARD' && (
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <label htmlFor="creditLimit">{t('form.creditLimit')}</label>
              <Controller
                name="creditLimit"
                control={control}
                render={({ field }) => (
                  <NumberInput
                    calculable
                    id="creditLimit"
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    min="0"
                    error={errors.creditLimit?.message}
                  />
                )}
              />
            </div>
            <div>
              <label htmlFor="representedByAccountId" className="mb-1.5 block text-sm font-medium">
                {t('form.accountSource')}
              </label>
              <Controller
                control={control}
                name="representedByAccountId"
                render={({ field }) => (
                  <AccountPicker
                    id="representedByAccountId"
                    aria-describedby="account-source-hint"
                    value={field.value ?? ''}
                    ref={field.ref}
                    onBlur={field.onBlur}
                    disabled={isEditing || accountsQuery.isLoading || accountsQuery.isError}
                    accounts={(accounts ?? []).filter(a => a.type === 'CREDIT_CARD')}
                    noneLabel={t('form.separateBalance')}
                    onValueChange={value => {
                      field.onChange(value);
                      const account = accounts?.find(a => a.id === Number(value));
                      if (account) {
                        setValue('currency', account.currency);
                        setValue(
                          'currentBalance',
                          ExactDecimal.max(
                            new ExactDecimal(
                              decimalField(
                                account,
                                account.ownBalance == null ? 'balance' : 'ownBalance'
                              )
                            ).negated(),
                            0
                          ).toFixed()
                        );
                      }
                    }}
                  />
                )}
              />
              {accountsQuery.isError && (
                <QueryError
                  message={t('accounts:loadError')}
                  onRetry={accountsQuery.refetch}
                  retrying={accountsQuery.isFetching}
                />
              )}
              <p id="account-source-hint" className="mt-1 text-xs text-text-secondary">
                {t('form.accountSourceHint')}
              </p>
            </div>
          </div>
        )}
      </FormSection>
      <FormSection title={t('common:formLayout.liabilityBalance')}>
        {liability?.balanceLocked && (
          <p id="balance-locked-hint" className="text-sm text-text-secondary">
            {t('form.balanceLocked')}
          </p>
        )}
        {/* Principal, Balance, and Currency Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 items-end">
          {/* Principal Amount */}
          <div>
            <label
              htmlFor="principal"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.principal')} *
            </label>
            <Controller
              name="principal"
              control={control}
              render={({ field }) => (
                <NumberInput
                  calculable
                  id="principal"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="0.00"
                  error={errors.principal?.message}
                  min={watch('type') === 'CREDIT_CARD' ? '0' : '0.01'}
                />
              )}
            />
          </div>

          {/* Current Balance */}
          {(isEditing || intent === 'existing' || watch('type') === 'CREDIT_CARD') && (
            <div>
              <div className="mb-1.5 flex items-center gap-2">
                <label htmlFor="currentBalance" className="text-sm font-medium text-text-primary">
                  {t('form.currentBalance')} *
                </label>
                {!liability?.balanceLocked && <HelpTooltip text={t('form.currentBalanceHint')} />}
              </div>
              <Controller
                name="currentBalance"
                control={control}
                render={({ field }) => (
                  <NumberInput
                    calculable
                    id="currentBalance"
                    aria-describedby={liability?.balanceLocked ? 'balance-locked-hint' : undefined}
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    placeholder="0.00"
                    error={errors.currentBalance?.message}
                    disabled={!!liability?.balanceLocked}
                    min="0"
                  />
                )}
              />
            </div>
          )}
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
                  placeholder={t('form.currencyPlaceholder')}
                  disabled={!!liability?.balanceLocked}
                  className="w-full"
                />
              )}
            />
            <FieldError id="currency" message={errors.currency?.message} />
            {/* Show exchange rate if different from base currency */}
            {selectedCurrency && selectedCurrency !== baseCurrency && (
              <div className="mt-2">
                <ExchangeRateInline from={selectedCurrency} to={baseCurrency} />
              </div>
            )}
          </div>
        </div>

        {/* Start Date */}
        <div>
          <label htmlFor="startDate" className="block text-sm font-medium text-text-primary mb-1.5">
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
                max={today}
                error={errors.startDate?.message}
              />
            )}
          />
        </div>
      </FormSection>
      <OptionalDetails
        title={t('form.repaymentDetails')}
        description={t('form.repaymentDetailsHint')}
        hasErrors={
          !!(
            errors.interestRate ||
            errors.insurancePercentage ||
            errors.minimumPayment ||
            errors.additionalFees ||
            errors.endDate ||
            errors.amortizationStartDate
          )
        }
      >
        {/* Rates Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 items-end gap-4">
          {/* Interest Rate */}
          <div>
            <label
              htmlFor="interestRate"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.interestRate')}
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
                  onChange={val => field.onChange(val === '' ? undefined : Number(val))}
                  onBlur={field.onBlur}
                  placeholder="0.00"
                  error={errors.interestRate?.message}
                  min="0"
                  max="100"
                />
              )}
            />
          </div>

          {/* Insurance Percentage */}
          <div>
            <label
              htmlFor="insurancePercentage"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.insurancePercentage')}
            </label>
            <Controller
              name="insurancePercentage"
              control={control}
              render={({ field }) => (
                <NumberInput
                  id="insurancePercentage"
                  value={
                    field.value !== undefined && !Number.isNaN(field.value)
                      ? String(field.value)
                      : ''
                  }
                  onChange={val => field.onChange(val === '' ? 0 : Number(val))}
                  onBlur={field.onBlur}
                  placeholder="0.00"
                  error={errors.insurancePercentage?.message}
                  min="0"
                  max="100"
                />
              )}
            />
          </div>

          {/* Minimum Payment */}
          <div>
            <label
              htmlFor="minimumPayment"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.minimumPayment')}
            </label>
            <Controller
              name="minimumPayment"
              control={control}
              render={({ field }) => (
                <NumberInput
                  calculable
                  id="minimumPayment"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="0.00"
                  error={errors.minimumPayment?.message}
                  min="0"
                />
              )}
            />
          </div>
        </div>

        {/* Dates and Fees Row */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          {/* One-time Fee */}
          <div>
            <label
              htmlFor="additionalFees"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.additionalFees')}
            </label>
            <Controller
              name="additionalFees"
              control={control}
              render={({ field }) => (
                <NumberInput
                  calculable
                  id="additionalFees"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  placeholder="0.00"
                  error={errors.additionalFees?.message}
                  min="0"
                />
              )}
            />
          </div>

          <div>
            <div className="mb-1.5 flex items-center gap-1.5">
              <label
                htmlFor="amortizationStartDate"
                className="text-sm font-medium text-text-primary"
              >
                {t('form.amortizationStartDate')}
              </label>
              <HelpTooltip text={t('form.amortizationStartDateHint')} className="shrink-0" />
            </div>
            <Controller
              name="amortizationStartDate"
              control={control}
              render={({ field }) => (
                <DateInput
                  id="amortizationStartDate"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.amortizationStartDate?.message}
                />
              )}
            />
          </div>

          {/* End Date */}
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
        </div>
      </OptionalDetails>
      <OptionalDetails
        title={t('form.lenderDetails')}
        hasErrors={!!(errors.notes || errors.institutionId)}
      >
        {/* Notes and Institution */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label
              htmlFor="institutionId"
              className="block text-sm font-medium text-text-primary mb-1.5"
            >
              {t('form.institution')}
            </label>
            <Controller
              name="institutionId"
              control={control}
              render={({ field }) => (
                <InstitutionSelector
                  id="institutionId"
                  value={field.value}
                  onValueChange={field.onChange}
                  placeholder={t('form.institutionPlaceholder')}
                  className="w-full"
                />
              )}
            />
          </div>

          <div>
            <label htmlFor="notes" className="block text-sm font-medium text-text-primary mb-1.5">
              {t('form.notes')}
            </label>
            <textarea
              id="notes"
              {...validationProps('notes', errors.notes?.message)}
              {...register('notes')}
              rows={2}
              placeholder={t('form.notesPlaceholder')}
              className="w-full px-3 py-2 rounded-lg bg-surface border border-border text-text-primary placeholder:text-text-muted text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150 resize-none"
            />
            <FormFieldLinks control={control} name="notes" />
            <FieldError id="notes" message={errors.notes?.message} />
          </div>
        </div>
      </OptionalDetails>
      {showPropertyLink && !isEditing && selectedType !== 'CREDIT_CARD' && (
        <OptionalDetails
          title={t('common:formLayout.financedItem')}
          description={t('common:formLayout.financedItemHint')}
          hasErrors={!!(errors.realEstateId || errors.financedAssetId)}
        >
          {/* Link to Real Estate property (only shown for MORTGAGE type, creation only) */}
          {showPropertyLink && selectedType === 'MORTGAGE' && !isEditing && (
            <div>
              <div className="mb-1.5 flex items-center gap-2">
                <label htmlFor="realEstateId" className="text-sm font-medium text-text-primary">
                  {t('form.linkToProperty')}{' '}
                  <span className="text-text-muted font-normal">({t('form.optional')})</span>
                </label>
                <HelpTooltip text={t('form.linkToPropertyHint')} />
              </div>
              <Controller
                name="realEstateId"
                control={control}
                render={({ field }) => (
                  <>
                    <AssetPicker
                      id="realEstateId"
                      assets={eligibleMortgageProperties(properties ?? [])}
                      noneLabel={t('form.noProperty')}
                      value={String(field.value ?? '')}
                      onValueChange={value => field.onChange(value ? Number(value) : undefined)}
                      ref={field.ref}
                      onBlur={field.onBlur}
                      disabled={propertiesQuery.isLoading || propertiesQuery.isError}
                    />
                    {propertiesQuery.isError && (
                      <QueryError
                        message={t('realEstate:loadError')}
                        onRetry={propertiesQuery.refetch}
                        retrying={propertiesQuery.isFetching}
                      />
                    )}
                  </>
                )}
              />
            </div>
          )}

          {showPropertyLink && !isEditing && selectedType !== 'MORTGAGE' && (
            <div className="space-y-2">
              <div className="flex items-center gap-1.5">
                <label htmlFor="financedAssetId" className="text-sm font-medium">
                  {t('form.financedAsset')}
                </label>
                <HelpTooltip text={t('form.assetLinkHint')} className="shrink-0" />
              </div>
              <Controller
                name="financedAssetId"
                control={control}
                render={({ field }) => (
                  <>
                    <AssetPicker
                      id="financedAssetId"
                      assets={assets.filter(
                        item =>
                          item.isPhysical && item.acquisitionType !== 'PLANNED' && !item.soldDate
                      )}
                      noneLabel={t('form.noAsset')}
                      value={String(field.value ?? '')}
                      onValueChange={value => field.onChange(value ? Number(value) : undefined)}
                      ref={field.ref}
                      onBlur={field.onBlur}
                      disabled={assetsQuery.isLoading || assetsQuery.isError}
                    />
                    {assetsQuery.isError && (
                      <QueryError
                        message={t('assets:loadError')}
                        onRetry={assetsQuery.refetch}
                        retrying={assetsQuery.isFetching}
                      />
                    )}
                  </>
                )}
              />
            </div>
          )}
        </OptionalDetails>
      )}
      {(isEditing || intent === 'existing') &&
        !liability?.balanceLocked &&
        Number(watch('currentBalance')) === 0 &&
        watch('type') !== 'CREDIT_CARD' && (
          <OptionalDetails title={t('form.paidHistory')}>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" {...register('previouslyFunded')} />
              {t('form.previouslyFunded')}
            </label>
          </OptionalDetails>
        )}
    </FinanceForm>
  );
}
