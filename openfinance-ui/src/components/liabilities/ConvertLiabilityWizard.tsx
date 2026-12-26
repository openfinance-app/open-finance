import { ValidatedForm } from '@/components/ui/ValidatedForm';
import { DateInput } from '@/components/ui/DateInput';
import { QueryError } from '@/components/ui/QueryError';
import { eligibleMortgageProperties } from '@/utils/mortgage-properties';
import { AssetPicker } from '@/components/ui/AssetPicker';
import { Label } from '@/components/ui/Label';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { FormFieldLinks } from '@/components/ui/FormFieldLinks';
import { LinkedText } from '@/components/ui/LinkedText';
import { useToday } from '@/hooks/useReportingCalendar';
import { decimalValue, decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { isAxiosError } from 'axios';
import { Button } from '@/components/ui/Button';
import { Input } from '@/components/ui/Input';
import { NumberInput } from '@/components/ui/NumberInput';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { FormDialog } from '@/components/ui/FormDialog';
import {
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/Dialog';
import { useFormDraft } from '@/hooks/useFormDraft';
import { useProperties } from '@/hooks/useRealEstate';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import {
  useConvertLiability,
  useLiabilityConversionCandidates,
  useLiabilityConversionEnabled,
} from '@/hooks/useLiabilityConversion';
import type {
  LiabilityConversionCandidate,
  LiabilityConversionRequest,
} from '@/hooks/useLiabilityConversion';
import type { LiabilityType } from '@/types/liability';
import { isValidDecimalString } from '@/utils/money';
import { apiErrorMessage } from '@/utils/api-error';
import { createSearchMatcher } from '@/utils/searchMatch';
import { getMonetaryScale } from '@/utils/currency';
import { OptionalDetails } from '@/components/ui/OptionalDetails';
import {
  ConversionPaymentSummary,
  LiabilityConversionPayments,
} from '@/components/liabilities/LiabilityConversionPayments';
import { SettledLoanReview } from '@/components/liabilities/SettledLoanReview';
import {
  conversionPaymentRequest,
  conversionPaymentTotals,
  paymentSelectionComplete,
  type SelectedConversionPayment,
} from '@/components/liabilities/liability-conversion-payments';
import {
  mortgagePresetTerms,
  matchesMortgagePreset,
  matchesMortgagePresetProperty,
} from '@/components/liabilities/imported-mortgage-preset';

interface Props {
  initialAccountId?: number;
  onClose: () => void;
  onConverted: (liabilityId: number) => void;
}

export function ConvertLiabilityWizard(props: Props) {
  const { t } = useTranslation('liabilities');
  const conversionEnabled = useLiabilityConversionEnabled();
  if (!conversionEnabled) return null;
  return (
    <FormDialog open onOpenChange={open => !open && props.onClose()}>
      <DialogContent className="sm:max-w-[720px] max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle className="break-words">{t('conversion.title')}</DialogTitle>
          <DialogDescription>{t('conversion.description')}</DialogDescription>
        </DialogHeader>
        <ConversionFlow {...props} />
      </DialogContent>
    </FormDialog>
  );
}

function Steps({ step }: { step: number }) {
  const { t } = useTranslation('liabilities');
  return (
    <ol aria-label={t('conversion.stepsLabel')} className="flex flex-wrap gap-x-5 gap-y-2 text-sm">
      {['source', 'details', 'payments', 'review'].map((key, index) => (
        <li
          key={key}
          aria-current={index === step ? 'step' : undefined}
          className={index === step ? 'font-semibold text-primary' : 'text-text-secondary'}
        >
          {index + 1}. {t(`conversion.steps.${key}`)}
        </li>
      ))}
    </ol>
  );
}

function ConversionFlow({ initialAccountId, onClose, onConverted }: Props) {
  const { t } = useTranslation('liabilities');
  const query = useLiabilityConversionCandidates();
  const [selected, setSelected] = useState(initialAccountId);
  const [search, setSearch] = useState('');
  const [source, setSource] = useState<LiabilityConversionCandidate | null>(null);
  const matches = createSearchMatcher(search);
  const filtered = (query.data ?? []).filter(item => matches(`${item.name} ${item.currency}`));
  const candidate = query.data?.find(item => item.accountId === selected);

  if (source)
    return (
      <ConversionDetails
        source={source}
        onClose={onClose}
        onConverted={onConverted}
        onBack={() => {
          setSource(null);
          void query.refetch();
        }}
      />
    );

  return (
    <div className="space-y-5">
      <Steps step={0} />
      {query.isPending ? (
        <p role="status">{t('conversion.loading')}</p>
      ) : query.isError ? (
        <div className="space-y-3">
          <p role="alert" className="text-error">
            {t('conversion.loadError')}
          </p>
          <Button variant="outline" onClick={() => void query.refetch()}>
            {t('conversion.retry')}
          </Button>
        </div>
      ) : !query.data?.length ? (
        <p className="text-sm text-text-secondary">{t('conversion.empty')}</p>
      ) : (
        <>
          <Input
            id="liability-source-search"
            label={t('conversion.search')}
            value={search}
            onChange={event => setSearch(event.target.value)}
          />
          <fieldset className="min-w-0 space-y-2">
            <legend className="mb-2 text-sm font-medium">{t('conversion.selectSource')}</legend>
            <div className="max-h-64 overflow-y-auto space-y-2 p-1">
              {filtered.map(item => (
                <label
                  key={item.accountId}
                  className={`flex min-w-0 cursor-pointer items-center gap-3 rounded-lg border p-3 hover:bg-surface-elevated ${selected === item.accountId ? 'border-primary' : 'border-border'}`}
                >
                  <input
                    type="radio"
                    name="liability-source"
                    value={item.accountId}
                    checked={selected === item.accountId}
                    onChange={() => setSelected(item.accountId)}
                    className="h-4 w-4 shrink-0 accent-primary focus-visible:ring-2 focus-visible:ring-primary"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="block break-words font-medium">{item.name}</span>
                    <span className="block break-words text-sm text-text-secondary">
                      {item.settlement
                        ? t('conversion.settlement.paidOff', {
                            count: item.settlement.repayments.length,
                          })
                        : item.currency}
                    </span>
                    <ConvertedAmount
                      amount={decimalValue(item, 'outstandingBalance') ?? item.outstandingBalance}
                      currency={item.currency}
                      className="text-sm font-mono tabular-nums"
                    />
                  </span>
                </label>
              ))}
              {!filtered.length && (
                <p role="status" className="text-sm text-text-secondary">
                  {t('conversion.noMatch')}
                </p>
              )}
            </div>
          </fieldset>
        </>
      )}
      <div className="flex flex-col-reverse gap-2 border-t border-border pt-4 sm:flex-row sm:justify-between">
        <Button variant="ghost" onClick={onClose}>
          {t('form.cancel')}
        </Button>
        <Button
          disabled={!candidate || query.isError || query.isPending}
          onClick={() => candidate && setSource(candidate)}
        >
          {t('wizard.next')}
        </Button>
      </div>
    </div>
  );
}

function ConversionDetails({
  source,
  onBack,
  onClose,
  onConverted,
}: {
  source: LiabilityConversionCandidate;
  onBack: () => void;
  onClose: () => void;
  onConverted: (id: number) => void;
}) {
  const today = useToday();
  const { t, i18n } = useTranslation('liabilities');
  const { date } = useDateFormatter();
  const [step, setStep] = useState(1);
  const review = step === 3;
  const [selectedPayments, setSelectedPayments] = useState<SelectedConversionPayment[]>([]);
  const { settlement } = source;
  const paymentTitle = settlement ? 'conversion.settlement.title' : 'conversion.payments.title';
  const [paymentsReady, setPaymentsReady] = useState(!!settlement);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<LiabilityConversionRequest | null>(null);
  const [operationId] = useState(() => crypto.randomUUID());
  const mutation = useConvertLiability();
  const propertiesQuery = useProperties();
  const properties = useMemo(() => propertiesQuery.data ?? [], [propertiesQuery.data]);
  const preset = !settlement && matchesMortgagePreset(source);
  const propertySuggested = useRef(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const debt = decimalField(source, 'outstandingBalance');
  const funded = settlement ? decimalField(settlement, 'fundedPrincipal') : debt;
  const types = [
    'LOAN',
    'MORTGAGE',
    'PERSONAL_LOAN',
    'AUTO_LOAN',
    'STUDENT_LOAN',
    'CREDIT_CARD',
    'OTHER',
  ] as const;
  const money = z
    .string()
    .refine(
      value => isValidDecimalString(value) && new ExactDecimal(value).gte(0),
      t('conversion.invalidAmount')
    );
  const schema = z
    .object({
      name: z.string().trim().min(1, t('conversion.nameRequired')).max(255),
      type: z.enum(types),
      principal: money,
      fundedPrincipal: money,
      startDate: z
        .string()
        .regex(/^\d{4}-\d{2}-\d{2}$/, t('conversion.invalidDate'))
        .refine(value => value <= today, t('conversion.invalidDate')),
      interestRate: z
        .string()
        .refine(
          value =>
            value === '' ||
            (isValidDecimalString(value) &&
              new ExactDecimal(value).gte(0) &&
              new ExactDecimal(value).lte(100)),
          t('conversion.invalidRate')
        ),
      minimumPayment: z
        .string()
        .refine(
          value => value === '' || (isValidDecimalString(value) && new ExactDecimal(value).gte(0)),
          t('conversion.invalidAmount')
        ),
      insurancePercentage: z
        .string()
        .refine(
          value =>
            value === '' ||
            (isValidDecimalString(value) &&
              new ExactDecimal(value).gte(0) &&
              new ExactDecimal(value).lte(100)),
          t('conversion.invalidRate')
        ),
      additionalFees: z
        .string()
        .refine(
          value => value === '' || (isValidDecimalString(value) && new ExactDecimal(value).gte(0)),
          t('conversion.invalidAmount')
        ),
      notes: z.string().max(1000, t('form.validation.notesTooLong')),
      endDate: z.string(),
      amortizationStartDate: z.string(),
      realEstateId: z.string(),
    })
    .superRefine((values, context) => {
      if (preset && values.type === 'MORTGAGE' && !values.realEstateId)
        context.addIssue({
          code: 'custom',
          path: ['realEstateId'],
          message: t('conversion.propertyRequired'),
        });
      if (
        isValidDecimalString(values.fundedPrincipal) &&
        new ExactDecimal(values.fundedPrincipal).lt(debt)
      )
        context.addIssue({
          code: 'custom',
          path: ['fundedPrincipal'],
          message: t('conversion.fundedMinimum'),
        });
      if (
        isValidDecimalString(values.principal) &&
        isValidDecimalString(values.fundedPrincipal) &&
        new ExactDecimal(values.principal).lt(values.fundedPrincipal)
      )
        context.addIssue({
          code: 'custom',
          path: ['principal'],
          message: t('conversion.principalMinimum'),
        });
      if (values.endDate && values.endDate < values.startDate)
        context.addIssue({
          code: 'custom',
          path: ['endDate'],
          message: t('conversion.invalidEndDate'),
        });
      if (
        values.amortizationStartDate &&
        (values.amortizationStartDate < values.startDate ||
          (values.endDate && values.amortizationStartDate > values.endDate))
      )
        context.addIssue({
          code: 'custom',
          path: ['amortizationStartDate'],
          message: t('form.validation.amortizationDateOrder'),
        });
    });
  const {
    register,
    control,
    handleSubmit,
    setValue,
    getValues,
    formState: { errors, isDirty },
  } = useForm<z.infer<typeof schema>>({
    shouldFocusError: false,
    resolver: zodResolver(schema),
    defaultValues: {
      name: source.name,
      type: 'LOAN',
      principal: funded,
      fundedPrincipal: funded,
      startDate: source.startDate,
      interestRate: '',
      minimumPayment: '',
      endDate: settlement?.paidOffDate ?? '',
      amortizationStartDate: '',
      realEstateId: '',
      insurancePercentage: '',
      additionalFees: '',
      notes: '',
      ...(preset ? mortgagePresetTerms(i18n.resolvedLanguage || i18n.language) : {}),
    },
  });
  const values = useWatch({ control });
  const cancel = useFormDraft(isDirty || step > 1 || pending !== null, mutation.isPending, onClose);
  const back = useFormDraft(isDirty, mutation.isPending, onBack);
  useEffect(() => {
    if (preset && propertiesQuery.isSuccess && !propertySuggested.current) {
      propertySuggested.current = true;
      const matches = properties.filter(
        property =>
          matchesMortgagePresetProperty(property.name) &&
          property.isActive !== false &&
          property.acquisitionType !== 'PLANNED' &&
          !property.soldDate &&
          !property.mortgageId
      );
      if (matches.length === 1 && !getValues('realEstateId'))
        setValue('realEstateId', String(matches[0].id));
    }
  }, [preset, properties, propertiesQuery.isSuccess, getValues, setValue]);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    heading.current?.closest('[role="dialog"]')?.scrollTo({ top: 0 });
  }, [step]);
  const submit = handleSubmit(async details => {
    setError(null);
    if (step === 1) {
      setStep(2);
      return;
    }
    if (!selectedPayments.every(paymentSelectionComplete)) {
      setError(t('conversion.payments.incomplete'));
      setStep(2);
      return;
    }
    if (
      conversionPaymentTotals(selectedPayments).PRINCIPAL.gt(
        new ExactDecimal(details.fundedPrincipal).minus(debt)
      )
    ) {
      setError(t('conversion.payments.principalExceeded'));
      setStep(2);
      return;
    }
    if (step === 2) {
      if (!paymentsReady) return;
      setStep(3);
      return;
    }
    if (mutation.isPending) return;
    const request = pending ?? {
      operationId,
      accountId: source.accountId,
      sourceRevision: source.sourceRevision,
      fundedPrincipal: details.fundedPrincipal,
      payments: selectedPayments.map(conversionPaymentRequest),
      liability: {
        name: details.name,
        type: details.type as LiabilityType,
        principal: details.principal,
        currentBalance: debt,
        currency: source.currency,
        realEstateId:
          details.type === 'MORTGAGE' && details.realEstateId
            ? Number(details.realEstateId)
            : undefined,
        startDate: details.startDate,
        endDate: details.endDate || undefined,
        amortizationStartDate: details.amortizationStartDate || undefined,
        interestRate: details.interestRate ? Number(details.interestRate) : undefined,
        minimumPayment: details.minimumPayment || undefined,
        insurancePercentage: details.insurancePercentage
          ? Number(details.insurancePercentage)
          : undefined,
        additionalFees: details.additionalFees || undefined,
        notes: details.notes || undefined,
      },
    };
    setPending(request);
    setError(null);
    try {
      onConverted((await mutation.mutateAsync(request)).id);
    } catch (failure) {
      if (
        isAxiosError(failure) &&
        failure.response &&
        failure.response.status >= 400 &&
        failure.response.status < 500
      )
        setPending(null);
      setError(apiErrorMessage(failure, t('conversion.error')));
    }
  });
  return (
    <ValidatedForm onSubmit={submit} className="space-y-5" noValidate>
      <Steps step={step} />
      <div className="flex items-center gap-1">
        <h3 ref={heading} tabIndex={-1} className="font-semibold focus:outline-none">
          {t(
            review
              ? 'conversion.reviewTitle'
              : step === 2
                ? paymentTitle
                : 'conversion.detailsTitle'
          )}
        </h3>
        {!review && step !== 2 && (
          <HelpTooltip
            label={t('common:aboutSection', { title: t('conversion.steps.details') })}
            text={t('conversion.termsHint')}
          />
        )}
      </div>
      {!(settlement && step === 2) && (
        <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-4">
          <span className="text-sm text-text-secondary">{t('conversion.outstanding')}</span>
          <ConvertedAmount
            amount={decimalValue(source, 'outstandingBalance') ?? source.outstandingBalance}
            currency={source.currency}
            className="font-mono font-semibold tabular-nums"
          />
        </div>
      )}
      <div hidden={step !== 1} className="space-y-4">
        {settlement && (
          <p className="text-sm text-text-secondary">{t('conversion.settlement.terms')}</p>
        )}
        {preset && <p className="text-sm text-text-secondary">{t('conversion.mortgagePreset')}</p>}
        <Input
          id="liability-conversion-name"
          label={t('conversion.name')}
          required
          maxLength={255}
          {...register('name')}
          error={errors.name?.message}
        />
        <div>
          <label htmlFor="liability-conversion-type" className="mb-1.5 block text-sm font-medium">
            {t('conversion.type')}
          </label>
          <select
            id="liability-conversion-type"
            {...register('type')}
            className="h-11 w-full rounded-lg border border-border bg-background px-3 text-sm focus-visible:ring-2 focus-visible:ring-primary"
          >
            {types.map(type => (
              <option key={type} value={type}>
                {t(`types.${type}`)}
              </option>
            ))}
          </select>
        </div>
        {values.type === 'MORTGAGE' && (
          <div>
            <Label
              htmlFor="liability-conversion-property"
              help={t('conversion.propertyHint')}
              descriptionId="liability-conversion-property-hint"
              className="mb-1.5 block text-sm font-medium"
            >
              {t('form.linkToProperty')} {preset ? '*' : `(${t('form.optional')})`}
            </Label>
            <Controller
              control={control}
              name="realEstateId"
              render={({ field }) => (
                <AssetPicker
                  id="liability-conversion-property"
                  assets={eligibleMortgageProperties(properties)}
                  noneLabel={t('form.noProperty')}
                  value={field.value}
                  onValueChange={field.onChange}
                  ref={field.ref}
                  onBlur={field.onBlur}
                  aria-required={preset}
                  aria-invalid={!!errors.realEstateId}
                  disabled={propertiesQuery.isLoading || propertiesQuery.isError}
                  aria-describedby={
                    errors.realEstateId
                      ? 'liability-conversion-property-hint liability-conversion-property-error'
                      : 'liability-conversion-property-hint'
                  }
                />
              )}
            />
            {errors.realEstateId && (
              <p
                id="liability-conversion-property-error"
                role="alert"
                className="text-sm text-error"
              >
                {errors.realEstateId.message}
              </p>
            )}
            {propertiesQuery.isError && (
              <QueryError
                message={t('conversion.propertyError')}
                onRetry={propertiesQuery.refetch}
                retrying={propertiesQuery.isFetching}
              />
            )}
          </div>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          {(['principal', 'fundedPrincipal'] as const).map(name => (
            <div key={name}>
              <label
                htmlFor={`liability-conversion-${name}`}
                className="mb-1.5 block text-sm font-medium"
              >
                {t(`conversion.${name}`)} ({source.currency})
              </label>
              <Controller
                name={name}
                control={control}
                render={({ field }) => (
                  <NumberInput
                    calculable
                    id={`liability-conversion-${name}`}
                    value={field.value}
                    onChange={field.onChange}
                    readOnly={!!settlement && name === 'fundedPrincipal'}
                    min={0}
                    error={errors[name]?.message}
                  />
                )}
              />
            </div>
          ))}
          {(
            [
              { name: 'startDate', label: t('conversion.startDate'), max: today },
              { name: 'endDate', label: t('conversion.endDate'), min: values.startDate },
              {
                name: 'amortizationStartDate',
                label: t('form.amortizationStartDate'),
                min: values.startDate,
                max: values.endDate || undefined,
                hint: t('form.amortizationStartDateHint'),
              },
            ] as const
          ).map(item => {
            const id = `liability-conversion-${item.name}`;
            const hint = 'hint' in item ? item.hint : undefined;
            return (
              <div key={item.name}>
                <label htmlFor={id} className="mb-1.5 block text-sm font-medium">
                  {item.label}
                  {item.name === 'startDate' && <span aria-hidden> *</span>}
                </label>
                <Controller
                  name={item.name}
                  control={control}
                  render={({ field }) => (
                    <DateInput
                      id={id}
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      required={item.name === 'startDate'}
                      requiredMessage={
                        item.name === 'startDate' ? t('conversion.invalidDate') : undefined
                      }
                      readOnly={item.name === 'startDate' && !!settlement}
                      min={'min' in item ? item.min : undefined}
                      max={'max' in item ? item.max : undefined}
                      error={errors[item.name]?.message}
                      aria-describedby={hint ? `${id}-help` : undefined}
                    />
                  )}
                />
                {hint && (
                  <p className="mt-1 text-xs text-text-secondary" id={`${id}-help`}>
                    {hint}
                  </p>
                )}
              </div>
            );
          })}
          {(['interestRate', 'minimumPayment', 'insurancePercentage'] as const).map(name => (
            <div key={name}>
              <label
                htmlFor={`liability-conversion-${name}`}
                className="mb-1.5 block text-sm font-medium"
              >
                {name === 'insurancePercentage'
                  ? t('form.insurancePercentage')
                  : `${t(`conversion.${name}`)} (${name === 'interestRate' ? '%' : source.currency})`}
              </label>
              <Controller
                name={name}
                control={control}
                render={({ field }) => (
                  <NumberInput
                    calculable={name === 'minimumPayment'}
                    id={`liability-conversion-${name}`}
                    value={field.value}
                    onChange={field.onChange}
                    min={0}
                    max={name !== 'minimumPayment' ? 100 : undefined}
                    error={errors[name]?.message}
                  />
                )}
              />
            </div>
          ))}
        </div>
        <OptionalDetails
          title={t('conversion.otherDetails')}
          hasErrors={!!errors.additionalFees || !!errors.notes}
        >
          <Label htmlFor="liability-conversion-fees" className="block text-sm font-medium">
            {t('form.additionalFees')} ({source.currency})
          </Label>
          <Controller
            name="additionalFees"
            control={control}
            render={({ field }) => (
              <NumberInput
                calculable
                id="liability-conversion-fees"
                aria-describedby="liability-conversion-fees-hint"
                value={field.value}
                onChange={field.onChange}
                min={0}
                error={errors.additionalFees?.message}
              />
            )}
          />
          <p className="text-sm text-text-secondary" id="liability-conversion-fees-hint">
            {t('conversion.feesHint')}
          </p>
          <label htmlFor="liability-conversion-notes" className="block text-sm font-medium">
            {t('form.notes')}
          </label>
          <textarea
            id="liability-conversion-notes"
            rows={6}
            maxLength={1000}
            {...register('notes')}
            className="w-full resize-y rounded-lg border border-border bg-background p-3 text-base md:text-sm"
            aria-invalid={!!errors.notes}
          />
          <FormFieldLinks control={control} name="notes" />
          {errors.notes && (
            <p role="alert" className="text-sm text-error">
              {errors.notes.message}
            </p>
          )}
        </OptionalDetails>
      </div>
      {settlement ? (
        step === 2 && (
          <SettledLoanReview settlement={settlement} currency={source.currency} showPayments />
        )
      ) : (
        <div hidden={step !== 2}>
          <LiabilityConversionPayments
            source={source}
            selected={selectedPayments}
            onChange={setSelectedPayments}
            active={step === 2}
            onReadyChange={setPaymentsReady}
          />
        </div>
      )}
      {review && (
        <div className="space-y-4">
          <dl className="space-y-3 text-sm">
            <ReviewRow label={t('conversion.source')}>{source.name}</ReviewRow>
            <ReviewRow label={t('conversion.name')}>{values.name}</ReviewRow>
            <ReviewRow label={t('conversion.type')}>{t(`types.${values.type}`)}</ReviewRow>
            <ReviewRow label={t('conversion.principal')}>
              <ConvertedAmount
                className="font-mono tabular-nums"
                amount={decimalValue(values, 'principal') ?? values.principal ?? 0}
                currency={source.currency}
              />
            </ReviewRow>
            <ReviewRow label={t('conversion.fundedPrincipal')}>
              <ConvertedAmount
                className="font-mono tabular-nums"
                amount={decimalValue(values, 'fundedPrincipal') ?? values.fundedPrincipal ?? 0}
                currency={source.currency}
              />
            </ReviewRow>
            <ReviewRow label={t('conversion.undrawn')}>
              <ConvertedAmount
                amount={new ExactDecimal(values.principal || 0)
                  .minus(values.fundedPrincipal || 0)
                  .toFixed()}
                currency={source.currency}
                className="font-mono tabular-nums"
              />
            </ReviewRow>
            {values.type === 'MORTGAGE' && values.realEstateId && (
              <ReviewRow label={t('form.linkToProperty')}>
                {properties.find(p => p.id === Number(values.realEstateId))?.name}
              </ReviewRow>
            )}
            <ReviewRow label={t('conversion.startDate')}>{date(values.startDate!)}</ReviewRow>
            {values.endDate && (
              <ReviewRow label={t('conversion.endDate')}>{date(values.endDate)}</ReviewRow>
            )}
            {values.interestRate && (
              <ReviewRow label={t('conversion.interestRate')}>{values.interestRate}%</ReviewRow>
            )}
            {values.amortizationStartDate && (
              <ReviewRow label={t('form.amortizationStartDate')}>
                {date(values.amortizationStartDate)}
              </ReviewRow>
            )}
            {values.minimumPayment && (
              <ReviewRow label={t('conversion.minimumPayment')}>
                <ConvertedAmount
                  className="font-mono tabular-nums"
                  amount={decimalValue(values, 'minimumPayment') ?? values.minimumPayment}
                  currency={source.currency}
                />
              </ReviewRow>
            )}
            {values.insurancePercentage && (
              <ReviewRow label={t('form.insurancePercentage')}>
                {values.insurancePercentage}%
              </ReviewRow>
            )}
            {values.insurancePercentage && values.principal && (
              <ReviewRow label={t('conversion.monthlyInsurance')}>
                <ConvertedAmount
                  amount={new ExactDecimal(values.principal)
                    .times(values.insurancePercentage)
                    .div(1200)
                    .toDecimalPlaces(getMonetaryScale(source.currency))
                    .toFixed()}
                  currency={source.currency}
                  className="font-mono tabular-nums"
                />
              </ReviewRow>
            )}
            {values.minimumPayment && values.insurancePercentage && values.principal && (
              <ReviewRow label={t('conversion.paymentWithInsurance')}>
                <ConvertedAmount
                  amount={new ExactDecimal(values.principal)
                    .times(values.insurancePercentage)
                    .div(1200)
                    .toDecimalPlaces(getMonetaryScale(source.currency))
                    .plus(values.minimumPayment)
                    .toFixed()}
                  currency={source.currency}
                  className="font-mono tabular-nums"
                />
              </ReviewRow>
            )}
            {values.additionalFees && (
              <ReviewRow label={t('form.additionalFees')}>
                <ConvertedAmount
                  amount={decimalValue(values, 'additionalFees') ?? values.additionalFees}
                  currency={source.currency}
                  className="font-mono tabular-nums"
                />
              </ReviewRow>
            )}
            {values.notes && (
              <ReviewRow label={t('form.notes')}>
                <LinkedText text={values.notes} />
              </ReviewRow>
            )}
          </dl>
          {settlement ? (
            <SettledLoanReview settlement={settlement} currency={source.currency} />
          ) : (
            <>
              <ConversionPaymentSummary payments={selectedPayments} currency={source.currency} />
              <p className="text-sm text-text-secondary">{t('conversion.payments.effect')}</p>
              <p className="text-sm text-text-secondary">
                {t('conversion.effect', { count: source.transactionCount })}
              </p>
            </>
          )}
        </div>
      )}
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      {pending && !mutation.isPending && (
        <p role="status" className="text-sm text-text-secondary">
          {t('conversion.retryHint')}
        </p>
      )}
      <div className="sticky -bottom-6 z-10 flex flex-wrap gap-2 border-t border-border bg-surface pt-4 pb-6">
        <Button type="button" variant="ghost" onClick={cancel} disabled={mutation.isPending}>
          {t('form.cancel')}
        </Button>
        <Button
          type="button"
          variant="outline"
          disabled={mutation.isPending || pending !== null}
          onClick={() => {
            setError(null);
            if (step > 1) setStep(step - 1);
            else back();
          }}
        >
          {t('conversion.back')}
        </Button>
        <Button
          type="submit"
          className="ml-auto"
          disabled={mutation.isPending || (step === 2 && !paymentsReady)}
        >
          {t(
            mutation.isPending
              ? 'conversion.converting'
              : pending
                ? 'conversion.retry'
                : review
                  ? 'conversion.confirm'
                  : step === 1
                    ? 'conversion.payments.next'
                    : 'conversion.review'
          )}
        </Button>
      </div>
    </ValidatedForm>
  );
}

function ReviewRow({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1 sm:flex-row sm:justify-between sm:gap-4">
      <dt className="text-text-secondary">{label}</dt>
      <dd className="break-words font-medium sm:max-w-[65%] sm:text-right">{children}</dd>
    </div>
  );
}
