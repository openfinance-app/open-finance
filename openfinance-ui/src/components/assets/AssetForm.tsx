import { validationProps } from '@/utils/validation-props';
import { FieldError } from '@/components/ui/ValidatedForm';
import { FormFieldLinks } from '@/components/ui/FormFieldLinks';
import { FinanceForm } from '@/components/ui/FinanceForm';
import { useToday } from '@/hooks/useReportingCalendar';
import { FormSection } from '@/components/ui/FormSection';
import { useFormDraft } from '@/hooks/useFormDraft';
import { OptionalDetails } from '@/components/ui/OptionalDetails';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';
import Decimal from 'decimal.js';
import { CURRENCY_CODE_PATTERN } from '@/utils/currency-code';
import { cn } from '@/lib/utils';
/**
 * AssetForm Component
 * Task 5.2.8: Create AssetForm component with validation
 * Task 6.2.15: Updated to use CurrencySelector component
 * Task 6.3.13: Updated to use baseCurrency from AuthContext
 * Task 9.2.5: Added conditional fields for physical assets
 * Task 12.1.12: Integrate attachments into forms
 *
 * Form for creating and editing assets with Zod validation and file attachments
 */
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useForm, useWatch, Controller } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Input } from '@/components/ui/Input';
import { Button } from '@/components/ui/Button';
import { CurrencySelector } from '@/components/ui/CurrencySelector';
import { DateInput } from '@/components/ui/DateInput';
import { NumberInput } from '@/components/ui/NumberInput';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { ExchangeRateInline } from '@/components/ui/ExchangeRateDisplay';
import { AccountSelector } from '@/components/ui/AccountSelector';
import { useAuthContext } from '@/context/AuthContext';
import { getAssetTypeName } from '@/hooks/useAssets';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { isValidDecimalString } from '@/utils/money';
import type { Asset, AssetRequest, AssetType } from '@/types/asset';

const assetTypes: AssetType[] = [
  'STOCK',
  'ETF',
  'CRYPTO',
  'BOND',
  'MUTUAL_FUND',
  //'REAL_ESTATE', // NOTE: Real estate has its own module
  'COMMODITY',
  'VEHICLE',
  'JEWELRY',
  'COLLECTIBLE',
  'ELECTRONICS',
  'FURNITURE',
  'OTHER',
];

const assetSelectClass =
  'w-full h-10 px-3 pr-8 rounded-lg bg-surface border border-border text-text-primary text-sm placeholder:text-text-muted hover:border-border/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:cursor-not-allowed disabled:opacity-50 transition-colors duration-150';

// Helper to check if asset type is physical
const isPhysicalAssetType = (type: AssetType): boolean => {
  return ['VEHICLE', 'JEWELRY', 'COLLECTIBLE', 'ELECTRONICS', 'FURNITURE'].includes(type);
};

interface AssetFormProps {
  asset?: Asset;
  initialType?: AssetType;
  kind?: 'physical' | 'financial';
  initialAcquisitionType?: 'PURCHASE' | 'GIFT' | 'PLANNED';
  onSubmit: (data: AssetRequest) => void;
  onCancel: () => void;
  serverError?: string | null;
  isLoading?: boolean;
  purchaseMode?: boolean;
  submitLabel?: string;
}

export function AssetForm({
  asset,
  initialType = 'STOCK',
  kind,
  initialAcquisitionType = 'PURCHASE',
  onSubmit,
  onCancel,
  serverError,
  isLoading,
  purchaseMode = false,
  submitLabel,
}: AssetFormProps) {
  const today = useToday();
  const isEditing = !!asset;
  const { baseCurrency } = useAuthContext();
  const { t } = useTranslation('assets');

  const assetSchema = useMemo(
    () =>
      z
        .object({
          accountId: z.number().optional(),
          name: z
            .string()
            .min(1, t('validation.nameRequired'))
            .max(255, t('validation.nameTooLong')),
          type: z.enum([
            'STOCK',
            'ETF',
            'CRYPTO',
            'BOND',
            'MUTUAL_FUND',
            'COMMODITY',
            'VEHICLE',
            'JEWELRY',
            'COLLECTIBLE',
            'ELECTRONICS',
            'FURNITURE',
            'OTHER',
          ]),
          acquisitionType: z.enum(['PURCHASE', 'GIFT', 'PLANNED']).optional(),
          symbol: z.string().max(20, t('validation.symbolTooLong')).optional().or(z.literal('')),
          quantity: z
            .string()
            .min(1, t('validation.quantityInvalid'))
            .refine(isValidDecimalString, t('validation.quantityInvalid'))
            .refine(
              v => isValidDecimalString(v) && new Decimal(v).gte(0),
              t('validation.quantityNonNegative')
            ),
          receivedValue: z
            .string()
            .refine(
              v => v === '' || (isValidDecimalString(v) && Number(v) >= 0),
              t('validation.purchasePriceInvalid')
            ),
          purchasePrice: z
            .string()
            .min(1, t('validation.purchasePriceInvalid'))
            .refine(isValidDecimalString, t('validation.purchasePriceInvalid'))
            .refine(v => Number(v) >= 0, t('validation.purchasePriceRequired')),
          currentPrice: z.string(),
          currency: z.string().regex(CURRENCY_CODE_PATTERN, t('validation.currencyInvalid')),
          purchaseDate: z.string().min(1, t('validation.purchaseDateRequired')),
          notes: z.string().max(1000, t('validation.notesTooLong')).optional().or(z.literal('')),
          serialNumber: z.string().max(255).optional().or(z.literal('')),
          brand: z.string().max(255).optional().or(z.literal('')),
          model: z.string().max(255).optional().or(z.literal('')),
          condition: z.preprocess(
            value => (value === '' || value == null ? undefined : value),
            z.enum(['NEW', 'EXCELLENT', 'GOOD', 'FAIR', 'POOR']).optional()
          ),
          warrantyExpiration: z.string().optional().or(z.literal('')),
          usefulLifeYears: z
            .number()
            .int(t('valuation.lifeRequired'))
            .min(1, t('valuation.lifeRequired'))
            .max(50, t('valuation.lifeRequired'))
            .optional(),
        })
        .superRefine((data, ctx) => {
          if (
            isPhysicalAssetType(data.type) &&
            isValidDecimalString(data.quantity) &&
            new Decimal(data.quantity).lt('0.00000001')
          ) {
            ctx.addIssue({
              code: 'custom',
              path: ['quantity'],
              message: t('validation.quantityRequired'),
            });
          }
          if (
            !isPhysicalAssetType(data.type) &&
            (!isValidDecimalString(data.currentPrice) || new ExactDecimal(data.currentPrice).lt(0))
          ) {
            ctx.addIssue({
              code: 'custom',
              path: ['currentPrice'],
              message: t(
                isValidDecimalString(data.currentPrice)
                  ? 'validation.currentPriceRequired'
                  : 'validation.currentPriceInvalid'
              ),
            });
          }
          if (data.acquisitionType !== 'PLANNED' && data.purchaseDate > today) {
            ctx.addIssue({
              code: 'custom',
              path: ['purchaseDate'],
              message: t('validation.purchaseDateFuture'),
            });
          }
        }),
    [t, today]
  );

  type AssetFormData = z.infer<typeof assetSchema>;

  const defaultValues = useMemo<AssetFormData>(
    () =>
      asset
        ? {
            accountId: asset.accountId ?? undefined,
            name: asset.name,
            type: asset.type === 'REAL_ESTATE' ? 'OTHER' : asset.type,
            symbol: asset.symbol || '',
            quantity: decimalField(asset, 'quantity'),
            purchasePrice: decimalField(asset, 'purchasePrice'),
            receivedValue: asset.receivedValue == null ? '' : decimalField(asset, 'receivedValue'),
            acquisitionType: asset.acquisitionType ?? 'PURCHASE',
            currentPrice: decimalField(asset, 'currentPrice', '0'),
            currency: asset.currency,
            purchaseDate: asset.purchaseDate,
            notes: asset.notes || '',
            serialNumber: asset.serialNumber || '',
            brand: asset.brand || '',
            model: asset.model || '',
            condition: asset.condition ?? undefined,
            warrantyExpiration: asset.warrantyExpiration || '',
            usefulLifeYears: asset.usefulLifeYears || undefined,
          }
        : {
            accountId: undefined,
            name: '',
            type: initialType as AssetFormData['type'],
            symbol: '',
            quantity: isPhysicalAssetType(initialType) ? '1' : '0',
            purchasePrice: '0',
            receivedValue: '',
            acquisitionType: initialAcquisitionType,
            currentPrice: '0',
            currency: baseCurrency || DEFAULT_CURRENCY,
            purchaseDate: today,
            notes: '',
            serialNumber: '',
            brand: '',
            model: '',
            condition: undefined,
            warrantyExpiration: '',
            usefulLifeYears: undefined,
          },
    [asset, today, baseCurrency, initialType, initialAcquisitionType]
  );

  const {
    register,
    handleSubmit,
    control,
    reset,
    setValue,
    getFieldState,
    formState: { errors, isDirty },
  } = useForm<z.input<typeof assetSchema>, unknown, AssetFormData>({
    shouldFocusError: false,
    resolver: zodResolver(assetSchema),
    defaultValues,
  });

  useEffect(() => {
    reset(defaultValues);
  }, [defaultValues, reset]);

  const [selectedCurrency, selectedType, acquisitionType] = useWatch({
    control,
    name: ['currency', 'type', 'acquisitionType'],
  });
  const isPhysicalAsset = isPhysicalAssetType(selectedType);
  useEffect(() => {
    if (!isEditing && isPhysicalAsset && !getFieldState('quantity').isDirty)
      setValue('quantity', '1');
  }, [isEditing, isPhysicalAsset, getFieldState, setValue]);

  const cancelWithGuard = useFormDraft(isDirty, !!isLoading, onCancel);

  const handleFormSubmit = handleSubmit(data => {
    const requestData: AssetRequest = {
      accountId: data.accountId ?? null,
      name: data.name,
      type: data.type,
      symbol: data.symbol || '',
      quantity: data.quantity.trim(),
      purchasePrice: data.purchasePrice.trim(),
      receivedValue: data.acquisitionType === 'GIFT' ? data.receivedValue.trim() || null : null,
      acquisitionType: data.acquisitionType,
      currency: data.currency,
      purchaseDate: data.purchaseDate,
      notes: data.notes || '',
    };
    // Add physical asset fields if applicable
    if (isPhysicalAsset) {
      // Owned items get their value from acquisition and dated entries in Value history.
      if (data.acquisitionType === 'PLANNED') requestData.currentPrice = '0';
      requestData.serialNumber = data.serialNumber || '';
      requestData.brand = data.brand || '';
      requestData.model = data.model || '';
      requestData.condition = data.condition ?? null;
      requestData.warrantyExpiration = data.warrantyExpiration || null;
      requestData.usefulLifeYears = data.usefulLifeYears || null;
    } else {
      requestData.currentPrice = data.currentPrice.trim();
    }

    onSubmit(requestData);
  });

  const currentPriceField = (
    <div>
      <label htmlFor="currentPrice" className="block text-sm font-medium text-text-primary mb-1.5">
        {t('form.currentPrice')}
        {'\u00a0*'}
      </label>
      <Controller
        name="currentPrice"
        control={control}
        render={({ field }) => (
          <NumberInput
            calculable
            id="currentPrice"
            value={field.value}
            onChange={field.onChange}
            onBlur={field.onBlur}
            placeholder="0.00"
            error={errors.currentPrice?.message}
            min="0"
          />
        )}
      />
    </div>
  );

  const conditionAndLife = (
    <div className="grid grid-cols-1 items-end gap-4 sm:grid-cols-2">
      <div className="min-w-0">
        <label
          htmlFor="asset-condition"
          className="mb-1.5 block text-sm font-medium text-text-primary"
        >
          {t('form.condition')}
        </label>
        <select
          id="asset-condition"
          {...register('condition')}
          className="h-11 w-full rounded-lg border border-border bg-surface px-3 text-sm text-text-primary focus-visible:ring-2 focus-visible:ring-primary focus-visible:outline-none md:h-10"
        >
          <option value="">{t('form.selectCondition')}</option>
          {(['NEW', 'EXCELLENT', 'GOOD', 'FAIR', 'POOR'] as const).map(item => (
            <option key={item} value={item}>
              {t(`form.conditions.${item}`)}
            </option>
          ))}
        </select>
      </div>
      <div>
        <div className="flex items-center gap-1 mb-1.5">
          <label htmlFor="usefulLifeYears" className="block text-sm font-medium text-text-primary">
            {t('form.usefulLifeYears')}
          </label>
          <HelpTooltip text={t('form.usefulLifeHint')} side="right" />
        </div>
        <Controller
          name="usefulLifeYears"
          control={control}
          render={({ field }) => (
            <NumberInput
              id="usefulLifeYears"
              value={
                field.value !== undefined && !Number.isNaN(field.value) ? String(field.value) : ''
              }
              onChange={val => field.onChange(val === '' ? undefined : Number(val))}
              onBlur={field.onBlur}
              placeholder={t('form.usefulLifePlaceholder')}
              error={errors.usefulLifeYears?.message}
              min="1"
              max="50"
            />
          )}
        />
      </div>
    </div>
  );

  return (
    <>
      <FinanceForm
        onSubmit={handleFormSubmit}
        noValidate
        className={
          purchaseMode
            ? '[&_input]:min-h-11 [&_input]:text-base [&_select]:min-h-11 [&_select]:text-base [&_input[inputmode=decimal]]:font-mono [&_input[inputmode=decimal]]:tabular-nums md:[&_input]:min-h-10 md:[&_input]:text-sm md:[&_select]:min-h-10 md:[&_select]:text-sm'
            : undefined
        }
        error={serverError}
        actions={
          <>
            <Button variant="ghost" type="button" onClick={cancelWithGuard} disabled={isLoading}>
              {t('form.cancel')}
            </Button>
            <Button variant="primary" type="submit" isLoading={isLoading}>
              {submitLabel ?? (isEditing ? t('form.updateAsset') : t('form.createAsset'))}
            </Button>
          </>
        }
      >
        <FormSection title={t('common:formLayout.assetIdentity')}>
          {asset?.investmentTracked && (
            <p id="investment-ledger-hint" className="text-sm text-text-secondary">
              {t('form.investmentTracked')}
            </p>
          )}
          <div className="grid grid-cols-1 items-end md:grid-cols-2 gap-4">
            <div className={purchaseMode ? 'md:col-span-2' : undefined}>
              <div className="mb-1.5 flex items-center gap-2">
                <label htmlFor="type" className="text-sm font-medium text-text-primary">
                  {t('form.assetType')} *
                </label>
                <HelpTooltip
                  text={[
                    t(isPhysicalAsset ? 'form.physicalIntro' : 'form.investmentIntro'),
                    !isPhysicalAsset && !isEditing ? t('ownership.investmentOpening') : '',
                  ]
                    .filter(Boolean)
                    .join(' ')}
                />
              </div>
              <select
                id="type"
                aria-required
                {...validationProps('type', errors.type?.message)}
                {...register('type')}
                className={assetSelectClass}
              >
                {assetTypes
                  .filter(
                    type =>
                      !asset?.investmentTracked ||
                      (!isPhysicalAssetType(type) && type !== 'REAL_ESTATE')
                  )
                  .filter(
                    type =>
                      !kind ||
                      (kind === 'physical' ? isPhysicalAssetType(type) : !isPhysicalAssetType(type))
                  )
                  .map(type => (
                    <option key={type} value={type}>
                      {getAssetTypeName(type)}
                    </option>
                  ))}
              </select>
              <FieldError id="type" message={errors.type?.message} />
            </div>

            {!isPhysicalAsset && (
              <>
                {/* Account (Optional) */}
                <div>
                  <div className="mb-1.5 flex items-center gap-2">
                    <label htmlFor="accountId" className="text-sm font-medium text-text-primary">
                      {t('form.account')}
                    </label>
                    {!asset?.investmentTracked && <HelpTooltip text={t('form.accountHint')} />}
                  </div>
                  <Controller
                    name="accountId"
                    control={control}
                    render={({ field }) => (
                      <AccountSelector
                        id="accountId"
                        ref={field.ref}
                        {...validationProps('accountId', errors.accountId?.message)}
                        disabled={asset?.investmentTracked}
                        value={field.value}
                        onValueChange={field.onChange}
                        className="w-full"
                      />
                    )}
                  />
                  <FieldError id="accountId" message={errors.accountId?.message} />
                </div>
              </>
            )}

            {isPhysicalAsset && !purchaseMode && (
              <div>
                <div className="mb-1.5 flex min-h-6 items-center gap-2">
                  <label
                    htmlFor="acquisitionType"
                    className="text-sm font-medium text-text-primary"
                  >
                    {t('form.acquisitionType')}
                  </label>
                  {!isEditing && acquisitionType !== 'PLANNED' && (
                    <HelpTooltip text={t('ownership.openingHint')} className="shrink-0" />
                  )}
                </div>
                <select
                  id="acquisitionType"
                  {...register('acquisitionType')}
                  className={assetSelectClass}
                >
                  {(['PURCHASE', 'GIFT', 'PLANNED'] as const)
                    .filter(type => asset?.acquisitionType !== 'PLANNED' || type === 'PLANNED')
                    .map(type => (
                      <option key={type} value={type}>
                        {t(`form.acquisitionTypes.${type}`)}
                      </option>
                    ))}
                </select>
              </div>
            )}
          </div>
          {/* Second Row: Name and Symbol */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Asset Name */}
            <div className={isPhysicalAsset ? 'md:col-span-2' : ''}>
              <label htmlFor="name" className="block text-sm font-medium text-text-primary mb-1.5">
                {t('form.assetName')} *
              </label>
              <Input
                id="name"
                {...register('name')}
                placeholder={t('form.assetNamePlaceholder')}
                error={errors.name?.message}
              />
            </div>

            {/* Symbol (Optional) - Hide for physical assets */}
            {!isPhysicalAsset && (
              <div>
                <label
                  htmlFor="symbol"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('form.symbol')}
                </label>
                <Input
                  id="symbol"
                  {...register('symbol')}
                  placeholder={t('form.symbolPlaceholder')}
                  error={errors.symbol?.message}
                />
              </div>
            )}
          </div>
        </FormSection>
        <FormSection
          title={t(isPhysicalAsset ? 'form.acquisitionType' : 'common:formLayout.assetValue')}
        >
          {/* Quantity and Prices Row */}
          <div
            className={cn(
              'grid items-end gap-4',
              isPhysicalAsset ? 'grid-cols-[minmax(5rem,1fr)_minmax(0,2fr)]' : 'grid-cols-1',
              isPhysicalAsset && acquisitionType !== 'GIFT' ? 'md:grid-cols-2' : 'md:grid-cols-3'
            )}
          >
            {/* Quantity */}
            <div>
              <label
                htmlFor="quantity"
                className="mb-1.5 block text-sm font-medium text-text-primary"
              >
                {t('form.quantity')}
                {'\u00a0*'}
              </label>
              <Controller
                name="quantity"
                control={control}
                render={({ field }) => (
                  <NumberInput
                    id="quantity"
                    aria-describedby={
                      asset?.investmentTracked ? 'investment-ledger-hint' : undefined
                    }
                    readOnly={asset?.investmentTracked}
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    placeholder="0.00"
                    error={errors.quantity?.message}
                    min={isPhysicalAsset ? '0.00000001' : '0'}
                  />
                )}
              />
            </div>

            {/* Purchase Price */}
            <div>
              <label
                htmlFor="purchasePrice"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t(
                  acquisitionType === 'PLANNED'
                    ? 'form.targetPrice'
                    : acquisitionType === 'GIFT'
                      ? 'form.acquisitionCost'
                      : isPhysicalAsset
                        ? 'form.itemPurchasePrice'
                        : 'form.purchasePrice'
                )}
                {'\u00a0*'}
              </label>
              <Controller
                name="purchasePrice"
                control={control}
                render={({ field }) => (
                  <NumberInput
                    calculable
                    id="purchasePrice"
                    readOnly={asset?.investmentTracked}
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    placeholder="0.00"
                    error={errors.purchasePrice?.message}
                    min="0"
                  />
                )}
              />
            </div>

            {acquisitionType === 'GIFT' && (
              <div className="col-span-full md:col-span-1">
                <div className="mb-1.5 flex items-center gap-1.5">
                  <label htmlFor="receivedValue" className="text-sm font-medium text-text-primary">
                    {t('form.receivedValue')}
                  </label>
                  <HelpTooltip text={t('form.receivedValueHelp')} className="shrink-0" />
                </div>
                <Controller
                  name="receivedValue"
                  control={control}
                  render={({ field }) => (
                    <NumberInput
                      calculable
                      id="receivedValue"
                      value={field.value}
                      onChange={field.onChange}
                      onBlur={field.onBlur}
                      min="0"
                      placeholder="0.00"
                      error={errors.receivedValue?.message}
                    />
                  )}
                />
              </div>
            )}

            {!isPhysicalAsset && currentPriceField}
          </div>

          {/* Currency and Purchase Date Row */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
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
                    disabled={asset?.investmentTracked}
                    value={field.value}
                    onValueChange={field.onChange}
                    placeholder={t('form.selectCurrencyPlaceholder')}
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

            {/* Purchase Date */}
            <div>
              <label
                htmlFor="purchaseDate"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t(
                  acquisitionType === 'PLANNED'
                    ? 'form.targetDate'
                    : acquisitionType === 'GIFT'
                      ? 'form.receivedDate'
                      : 'form.purchaseDate'
                )}{' '}
                *
              </label>
              <Controller
                name="purchaseDate"
                control={control}
                render={({ field }) => (
                  <DateInput
                    id="purchaseDate"
                    disabled={asset?.investmentTracked}
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    max={acquisitionType === 'PLANNED' ? undefined : today}
                    error={errors.purchaseDate?.message}
                  />
                )}
              />
            </div>
          </div>
        </FormSection>
        {/* Physical Asset Fields (Task 9.2.5) */}
        {isPhysicalAsset && (
          <OptionalDetails
            title={t('form.physicalDetails')}
            description={t('form.physicalDetailsHint')}
            hasErrors={
              !!(
                errors.brand ||
                errors.model ||
                errors.serialNumber ||
                errors.warrantyExpiration ||
                errors.condition ||
                errors.usefulLifeYears
              )
            }
          >
            {/* Brand and Model Row */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label
                  htmlFor="brand"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('form.brand')}
                </label>
                <Input
                  id="brand"
                  {...register('brand')}
                  placeholder={t('form.brandPlaceholder')}
                  error={errors.brand?.message}
                />
              </div>
              <div>
                <label
                  htmlFor="model"
                  className="block text-sm font-medium text-text-primary mb-1.5"
                >
                  {t('form.model')}
                </label>
                <Input
                  id="model"
                  {...register('model')}
                  placeholder={t('form.modelPlaceholder')}
                  error={errors.model?.message}
                />
              </div>
            </div>
            {/* Serial Number */}
            <div>
              <label
                htmlFor="serialNumber"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('form.serialNumber')}
              </label>
              <Input
                id="serialNumber"
                {...register('serialNumber')}
                placeholder={t('form.serialNumberPlaceholder')}
                error={errors.serialNumber?.message}
              />
            </div>

            {/* Condition */}
            {conditionAndLife}
            <div>
              <label
                htmlFor="warrantyExpiration"
                className="block text-sm font-medium text-text-primary mb-1.5"
              >
                {t('form.warrantyExpiration')}
              </label>
              <Controller
                name="warrantyExpiration"
                control={control}
                render={({ field }) => (
                  <DateInput
                    id="warrantyExpiration"
                    value={field.value}
                    onChange={field.onChange}
                    onBlur={field.onBlur}
                    error={errors.warrantyExpiration?.message}
                  />
                )}
              />
            </div>
          </OptionalDetails>
        )}

        <OptionalDetails title={t('form.moreDetails')} hasErrors={!!errors.notes}>
          {isPhysicalAsset && (
            <div>
              {' '}
              {/* Account (Optional) */}
              <div>
                <div className="mb-1.5 flex items-center gap-2">
                  <label htmlFor="accountId" className="text-sm font-medium text-text-primary">
                    {t('form.account')}
                  </label>
                  <HelpTooltip text={t('form.accountHint')} />
                </div>
                <Controller
                  name="accountId"
                  control={control}
                  render={({ field }) => (
                    <AccountSelector
                      id="accountId"
                      ref={field.ref}
                      {...validationProps('accountId', errors.accountId?.message)}
                      value={field.value}
                      onValueChange={field.onChange}
                      className="w-full"
                    />
                  )}
                />
                <FieldError id="accountId" message={errors.accountId?.message} />
              </div>
            </div>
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
    </>
  );
}
