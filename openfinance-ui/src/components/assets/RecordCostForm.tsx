import { QueryError } from '@/components/ui/QueryError';
import { AccountPicker } from '@/components/ui/AccountPicker';
import { FormFieldLinks } from '@/components/ui/FormFieldLinks';
import { useToday } from '@/hooks/useReportingCalendar';
import { buildTransactionsLink } from '@/utils/navigation';
import { useId } from 'react';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router';
import { isAxiosError } from 'axios';
import { useAccounts } from '@/hooks/useAccounts';
import { useCreateTransaction } from '@/hooks/useTransactions';
import { Button } from '@/components/ui/Button';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { Input } from '@/components/ui/Input';
import { SimpleSelect } from '@/components/ui/SimpleSelect';
import { NumberInput } from '@/components/ui/NumberInput';
import { DateInput } from '@/components/ui/DateInput';
import { ExactDecimal } from '@/utils/exact-decimal';
import { isValidDecimalString } from '@/utils/money';
import { ImprovementValuationFields } from '@/components/assets/ImprovementValuationFields';

type CostTarget = {
  id: number;
  name: string;
  currency: string;
  kind: 'asset' | 'property';
  acquisitionType?: string;
  purchaseDate?: string;
};

const costTypes = ['MAINTENANCE', 'CAPITAL_IMPROVEMENT'] as const;

/** A focused expense form: the item and its currency are supplied by the detail view. */
export function RecordCostForm({
  target,
  onClose,
}: {
  target: CostTarget;
  onClose: (savedType?: (typeof costTypes)[number]) => void;
}) {
  const today = useToday();
  const { t } = useTranslation('assets');
  const id = useId();
  const accounts = useAccounts('active');
  const create = useCreateTransaction();
  const eligibleAccounts = (accounts.data ?? []).filter(a => a.currency === target.currency);
  const schema = z
    .object({
      accountId: z
        .string()
        .refine(
          value => eligibleAccounts.some(a => a.id === Number(value)),
          t('costEntry.accountRequired')
        ),
      description: z.string().trim().min(1, t('costEntry.descriptionRequired')).max(255),
      amount: z
        .string()
        .refine(
          value => isValidDecimalString(value) && new ExactDecimal(value).gt(0),
          t('costEntry.amountRequired')
        ),
      date: z.string().min(1, t('costEntry.dateRequired')),
      movementType: z.enum(costTypes),
      valuationChange: z
        .string()
        .refine(
          value => isValidDecimalString(value) && new ExactDecimal(value).gte(0),
          t('costEntry.valueRequired')
        ),
    })
    .refine(
      values =>
        target.acquisitionType !== 'PLANNED' &&
        values.date <= today &&
        (!target.purchaseDate || values.date >= target.purchaseDate),
      { path: ['movementType'], message: t('costEntry.acquireFirst') }
    );
  const {
    register,
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      accountId: '',
      description: '',
      amount: '',
      date: today,
      movementType: 'MAINTENANCE',
      valuationChange: '0',
    },
  });
  const [movementType, amount] = useWatch({ control, name: ['movementType', 'amount'] });
  const submit = handleSubmit(async values => {
    try {
      await create.mutateAsync({
        accountId: Number(values.accountId),
        type: 'EXPENSE',
        amount: values.amount.trim(),
        currency: target.currency,
        date: values.date,
        description: values.description,
        movementType: values.movementType,
        valuationChange:
          values.movementType === 'CAPITAL_IMPROVEMENT' ? values.valuationChange : undefined,
        ...(target.kind === 'asset' ? { assetId: target.id } : { realEstateId: target.id }),
      });
      onClose(values.movementType);
    } catch {
      // Keep the entered values available for correction or retry.
    }
  });

  return (
    <form onSubmit={submit} noValidate className="space-y-4 border-t border-border pt-4">
      <div className="flex items-center gap-2">
        <h4 className="font-semibold">{t('costEntry.title', { name: target.name })}</h4>
        <HelpTooltip text={t('costEntry.hint')} />
      </div>
      <fieldset disabled={create.isPending} className="space-y-4">
        <div>
          <div className="mb-1.5 flex items-center gap-2">
            <label htmlFor={`${id}-kind`} className="text-sm font-medium">
              {t('costEntry.kind')}
            </label>
            <HelpTooltip
              text={t(
                movementType === 'MAINTENANCE'
                  ? 'costEntry.maintenanceHint'
                  : 'costEntry.improvementHint'
              )}
            />
          </div>
          <SimpleSelect
            className="h-11 text-base md:h-10 md:text-sm"
            id={`${id}-kind`}
            {...register('movementType')}
          >
            <option value="MAINTENANCE">{t('costEntry.maintenance')}</option>
            <option value="CAPITAL_IMPROVEMENT" disabled={target.acquisitionType === 'PLANNED'}>
              {t('costEntry.improvement')}
            </option>
          </SimpleSelect>
          {target.acquisitionType === 'PLANNED' && (
            <p className="mt-1 text-sm text-text-secondary">{t('costEntry.acquireFirst')}</p>
          )}
          {errors.movementType && (
            <p role="alert" className="mt-1 text-sm text-error">
              {errors.movementType.message}
            </p>
          )}
        </div>
        <div>
          <label htmlFor={`${id}-description`} className="mb-1.5 block text-sm font-medium">
            {t('costEntry.description')}
          </label>
          <Input
            className="h-11 text-base md:h-10 md:text-sm"
            id={`${id}-description`}
            {...register('description')}
            error={errors.description?.message}
          />
          <FormFieldLinks control={control} name="description" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor={`${id}-amount`} className="mb-1.5 block text-sm font-medium">
              {t('costEntry.amount', { currency: target.currency })}
            </label>
            <Controller
              name="amount"
              control={control}
              render={({ field }) => (
                <NumberInput
                  calculable
                  className="h-11 font-mono text-base tabular-nums md:h-10 md:text-sm"
                  id={`${id}-amount`}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  min="0"
                  error={errors.amount?.message}
                />
              )}
            />
          </div>
          <div>
            <label htmlFor={`${id}-date`} className="mb-1.5 block text-sm font-medium">
              {t('costEntry.date')}
            </label>
            <Controller
              name="date"
              control={control}
              render={({ field }) => (
                <DateInput
                  min={target.purchaseDate}
                  max={today}
                  className="h-11 text-base md:h-10 md:text-sm"
                  id={`${id}-date`}
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.date?.message}
                />
              )}
            />
          </div>
        </div>
        <div>
          <label htmlFor={`${id}-account`} className="mb-1.5 block text-sm font-medium">
            {t('costEntry.account')}
          </label>
          <Controller
            control={control}
            name="accountId"
            render={({ field }) => (
              <AccountPicker
                id={`${id}-account`}
                accounts={eligibleAccounts}
                value={field.value}
                onValueChange={field.onChange}
                ref={field.ref}
                onBlur={field.onBlur}
                disabled={accounts.isLoading || accounts.isError}
                placeholder={t('costEntry.selectAccount')}
                aria-required
                aria-invalid={!!errors.accountId}
                aria-describedby={errors.accountId ? `${id}-account-error` : undefined}
              />
            )}
          />
          {errors.accountId && (
            <p id={`${id}-account-error`} role="alert" className="mt-1 text-sm text-error">
              {errors.accountId.message}
            </p>
          )}
          {accounts.isError && (
            <QueryError
              message={t('costEntry.accountsError')}
              onRetry={accounts.refetch}
              retrying={accounts.isFetching}
            />
          )}
          {!accounts.isLoading && !accounts.isError && eligibleAccounts.length === 0 && (
            <p role="status" className="mt-1 text-sm text-text-secondary">
              {t('costEntry.noAccount', { currency: target.currency })}{' '}
              <Link to="/accounts" className="text-link">
                {t('costEntry.manageAccounts')}
              </Link>
            </p>
          )}
        </div>
        {movementType === 'CAPITAL_IMPROVEMENT' && (
          <Controller
            name="valuationChange"
            control={control}
            render={({ field }) => (
              <ImprovementValuationFields
                amount={amount}
                currency={target.currency}
                value={field.value}
                onChange={field.onChange}
                error={errors.valuationChange?.message}
              />
            )}
          />
        )}
        <p className="text-xs text-text-secondary">
          {t('costEntry.existingHint')}{' '}
          <Link
            to={buildTransactionsLink(
              target.kind === 'property' ? { realEstateId: target.id } : { assetId: target.id }
            )}
            className="text-link"
          >
            {t('costEntry.transactions')}
          </Link>
        </p>
      </fieldset>
      {create.error && (
        <p role="alert" className="text-sm text-error">
          {isAxiosError<{ message?: string }>(create.error) && create.error.response?.data?.message
            ? create.error.response.data.message
            : t('costEntry.error')}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" onClick={() => onClose()} disabled={create.isPending}>
          {t('form.cancel')}
        </Button>
        <Button
          type="submit"
          isLoading={create.isPending}
          disabled={accounts.isLoading || accounts.isError || !eligibleAccounts.length}
        >
          {t('costEntry.save')}
        </Button>
      </div>
    </form>
  );
}
