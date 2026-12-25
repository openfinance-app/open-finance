import { zodResolver } from '@hookform/resolvers/zod';
import { Controller, useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { ValuationMethod } from '@/components/assets/ValuationMethod';
import { PropertyEstimate } from '@/components/real-estate/PropertyEstimate';
import { usePropertyEstimate } from '@/hooks/use-property-market';
import type { RealEstateProperty } from '@/types/realEstate';
import { Button } from '@/components/ui/Button';
import { DateInput } from '@/components/ui/DateInput';
import { NumberInput } from '@/components/ui/NumberInput';
import { EstimateHint } from '@/components/assets/DepreciationEstimate';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useDateFormatter } from '@/hooks/useDateFormatter';
import { useToday } from '@/hooks/useReportingCalendar';
import type {
  Asset,
  AssetValuation,
  AssetValuationHistory,
  AssetValuationRequest,
} from '@/types/asset';
import { apiErrorMessage } from '@/utils/api-error';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { formatExactNumber } from '@/utils/format';
import { isValidDecimalString } from '@/utils/money';
import { automaticEstimate, referenceValuation } from '@/utils/physical-depreciation';

interface AssetValuationFormProps {
  asset: Asset | RealEstateProperty;
  history: AssetValuationHistory;
  onCancel: () => void;
  entry?: AssetValuation;
  onSave: (request: AssetValuationRequest) => void;
  saving: boolean;
  error: unknown;
}

export function AssetValuationForm({
  asset,
  history,
  entry,
  onCancel,
  onSave,
  saving,
  error,
}: AssetValuationFormProps) {
  const { t } = useTranslation('assets');
  const { t: tr } = useTranslation('realEstate');
  const today = useToday();
  const { date } = useDateFormatter();
  const { entries } = history;
  const isProperty = 'propertyType' in asset;
  const hasBasis =
    isProperty || asset.depreciationBasis != null || entry?.depreciationBasis != null;
  const otherDates = entries.filter(row => row.effectiveDate !== entry?.effectiveDate);
  const collision = (day: string): boolean => otherDates.some(row => row.effectiveDate === day);
  const schema = z
    .object({
      effectiveDate: z
        .string()
        .refine(day => day >= asset.purchaseDate && day <= today, t('valuation.invalidDate')),
      valuationMode: z.enum(['MANUAL', 'AUTOMATIC']),
      value: z.string().trim(),
    })
    .superRefine(({ valuationMode, value, effectiveDate }, ctx) => {
      if (entry && collision(effectiveDate)) {
        ctx.addIssue({
          code: 'custom',
          path: ['effectiveDate'],
          message: t('valuation.duplicate'),
        });
      }
      if (
        valuationMode === 'MANUAL' &&
        (!isValidDecimalString(value) || new ExactDecimal(value).lt(0))
      ) {
        ctx.addIssue({ code: 'custom', path: ['value'], message: t('valuation.valueRequired') });
      }
      if (valuationMode === 'AUTOMATIC' && !hasBasis) {
        ctx.addIssue({
          code: 'custom',
          path: ['valuationMode'],
          message: t('valuation.editSettings'),
        });
      }
    });
  const {
    control,
    handleSubmit,
    formState: { errors },
  } = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      effectiveDate: entry?.effectiveDate ?? today,
      valuationMode: entry?.valuationMode ?? 'MANUAL',
      value: entry?.valuationMode === 'MANUAL' ? decimalField(entry, 'value') : '',
    },
  });
  const [selected, mode] = useWatch({
    control,
    name: ['effectiveDate', 'valuationMode'],
  });
  const automatic = mode === 'AUTOMATIC';
  const market = usePropertyEstimate(
    isProperty && automatic && selected >= asset.purchaseDate && selected <= today
      ? asset.id
      : null,
    selected,
    entry?.effectiveDate
  );
  const automaticAvailable = isProperty
    ? !!market.data && !market.isFetching && !market.isError
    : hasBasis;
  // The endpoint returns one effective change per day, newest first.
  const next = otherDates
    .slice()
    .reverse()
    .find(entry => entry.effectiveDate > selected);
  const replaces = !entry && collision(selected);
  const previewDate = next ? selected : today;
  const period = { start: selected, history, entry };
  const estimate = isProperty
    ? market.data
      ? decimalField(market.data, 'value')
      : null
    : automatic && automaticAvailable
      ? automaticEstimate(
          {
            type: asset.type,
            acquisitionType: asset.acquisitionType,
            quantity: decimalField(asset, 'quantity'),
            purchasePrice: decimalField(asset, 'purchasePrice'),
            purchaseDate: asset.purchaseDate,
            receivedValue: decimalField(asset, 'receivedValue'),
            condition: entry?.valuationMode === 'AUTOMATIC' ? entry.condition : asset.condition,
          },
          previewDate,
          period
        )
      : null;
  const submit = handleSubmit(({ effectiveDate, valuationMode, value }) => {
    if (saving || (valuationMode === 'AUTOMATIC' && !automaticAvailable)) return;
    onSave(
      valuationMode === 'MANUAL'
        ? { effectiveDate, valuationMode, value }
        : { effectiveDate, valuationMode }
    );
  });

  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={
        entry ? t('valuation.editRow', { date: date(entry.effectiveDate) }) : t('valuation.add')
      }
      className="space-y-3 border-y border-border py-4"
      onKeyDown={event => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          if (!saving) onCancel();
        }
      }}
    >
      <fieldset
        disabled={saving}
        className="grid min-w-0 items-start gap-3 sm:grid-cols-2 md:grid-cols-[minmax(14rem,1.3fr)_1fr_1fr]"
      >
        <Controller
          name="valuationMode"
          control={control}
          render={({ field }) => <ValuationMethod value={field.value} onChange={field.onChange} />}
        />
        <div>
          <label htmlFor="valuation-date" className="mb-1.5 block text-sm font-medium">
            {t('valuation.date')}
          </label>
          <Controller
            name="effectiveDate"
            control={control}
            render={({ field }) => (
              <DateInput
                id="valuation-date"
                required
                value={field.value}
                min={asset.purchaseDate}
                max={today}
                onChange={field.onChange}
                onBlur={field.onBlur}
                error={errors.effectiveDate?.message}
              />
            )}
          />
        </div>
        {automatic ? (
          <div className="text-sm sm:col-span-2 md:col-span-1">
            {automaticAvailable ? (
              <>
                <span className="mb-1.5 block font-medium">
                  {next && selected
                    ? t('valuation.estimateAt', { date: date(selected) })
                    : t('valuation.today')}
                </span>
                <div
                  className="flex min-h-10 items-center font-mono text-lg font-semibold tabular-nums"
                  aria-live="polite"
                >
                  {estimate == null ? (
                    '—'
                  ) : (
                    <ConvertedAmount
                      amount={estimate}
                      currency={market.data?.currency ?? asset.currency}
                      conversionDate={previewDate}
                    />
                  )}
                </div>
              </>
            ) : isProperty ? (
              <p role="status" className="text-text-secondary">
                {market.isError
                  ? tr('market.error')
                  : market.isFetching
                    ? tr('market.loading')
                    : tr('market.unavailable')}
              </p>
            ) : (
              <p className="text-error">{t('valuation.editSettings')}</p>
            )}
          </div>
        ) : (
          <div className="min-w-0 sm:col-span-2 md:col-span-1">
            <label htmlFor="valuation-value" className="mb-1.5 block text-sm font-medium">
              {t('valuation.value', { currency: entry?.currency ?? asset.currency })}
            </label>
            <Controller
              name="value"
              control={control}
              render={({ field }) => (
                <NumberInput
                  id="valuation-value"
                  calculable
                  showCalculationExample={false}
                  min="0"
                  placeholder="0.00"
                  value={field.value}
                  onChange={field.onChange}
                  onBlur={field.onBlur}
                  error={errors.value?.message}
                />
              )}
            />
            {!isProperty && asset.quantity !== 1 && (
              <p className="mt-1 text-sm text-text-secondary">
                {t('valuation.allUnits', {
                  quantity: formatExactNumber(decimalField(asset, 'quantity')),
                })}
              </p>
            )}
          </div>
        )}
        <div aria-live="polite" className="col-span-full space-y-1 text-sm text-text-secondary">
          {automatic && automaticAvailable && isProperty && (
            <PropertyEstimate estimate={market.data} />
          )}
          {automatic && automaticAvailable && !isProperty && (
            <p>
              <EstimateHint
                type={asset.type}
                reference={referenceValuation(asset.purchaseDate, period)}
                savedSchedule={
                  entry?.valuationMode === 'AUTOMATIC' && entry.depreciationRate != null
                }
              />
            </p>
          )}
          {selected && (!automatic || automaticAvailable) && (
            <p>
              {next
                ? t(
                    entry && entry.effectiveDate === entries[0]?.effectiveDate
                      ? 'valuation.moveLatest'
                      : 'valuation.older',
                    { date: date(next.effectiveDate) }
                  )
                : isProperty && !automatic && entries[0]?.valuationMode === 'AUTOMATIC'
                  ? tr('market.stopsAutomatic')
                  : t(
                      !isProperty && !automatic && asset.valuationMode === 'AUTOMATIC'
                        ? 'valuation.stopsAutomatic'
                        : 'valuation.changesToday'
                    )}
            </p>
          )}
          {next?.valuationMode === 'AUTOMATIC' &&
            next.depreciationRate == null &&
            (!automatic || entry?.valuationMode === 'MANUAL') && (
              <p>{t('valuation.recalculate')}</p>
            )}
          {replaces && <p className="font-medium text-text-primary">{t('valuation.replaces')}</p>}
        </div>
      </fieldset>
      {error != null && (
        <p role="alert" className="text-sm text-error">
          {apiErrorMessage(error, t('valuation.saveError'))}
        </p>
      )}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" variant="ghost" disabled={saving} onClick={onCancel}>
          {t('form.cancel')}
        </Button>
        <Button type="submit" isLoading={saving} disabled={automatic && !automaticAvailable}>
          {t(entry ? 'valuation.saveChanges' : 'valuation.save')}
        </Button>
      </div>
    </form>
  );
}
