import { QueryError } from '@/components/ui/QueryError';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { decimalValue } from '@/utils/exact-decimal';
/**
 * PropertySelector Component
 *
 * Searchable dropdown selector for user's existing properties to populate comparator fields.
 * Uses a search-enabled dropdown pattern consistent with AccountSelector and LiabilitySelector.
 */

import React, { useState, useRef } from 'react';
import { Loader2, MapPin } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useConvertCurrency } from '@/hooks/useCurrency';
import { useCountryToolConfig } from '@/hooks/useCountryToolConfig';
import { multiply } from '@/utils/money';
import { useProperties } from '@/hooks/useRealEstate';
import { useAuthContext } from '@/context/AuthContext';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { getPropertyTypeName } from '@/types/realEstate';
import type { BuyRentInputs } from '@/types/realEstateTools';
export interface PropertySelectorProps {
  onPropertySelect: (propertyData: Partial<BuyRentInputs>) => void;
  placeholder?: string;
  className?: string;
}

export const PropertySelector: React.FC<PropertySelectorProps> = ({
  onPropertySelect,
  placeholder,
  className,
}) => {
  const { t } = useTranslation('realEstate');
  const { t: tc } = useTranslation('common');
  const resolvedPlaceholder = placeholder ?? t('propertySelector.selectProperty');
  const { data: properties, isLoading, isError, isFetching, refetch } = useProperties();
  const { baseCurrency } = useAuthContext();
  const conversion = useConvertCurrency();
  const { buyVsRentInitialInputs } = useCountryToolConfig();
  const [conversionError, setConversionError] = useState<string | null>(null);
  const selection = useRef(0);
  const [selectedId, setSelectedId] = useState<string>();
  const handlePropertySelect = async (propertyId: string) => {
    const currentSelection = ++selection.current;
    const property = (properties || []).find(p => String(p.id) === propertyId);
    if (!property) return;
    setConversionError(null);
    try {
      const currency = property.currency || baseCurrency;
      const rate =
        currency === baseCurrency
          ? 1
          : (
              await conversion.mutateAsync({
                amount: 1,
                fromCurrency: currency,
                toCurrency: baseCurrency,
              })
            ).exchangeRate;
      if (!Number.isFinite(rate) || rate <= 0) throw new Error('Invalid exchange rate');
      if (selection.current !== currentSelection) return;
      const rent =
        property.rentalIncome == null
          ? buyVsRentInitialInputs.rental.monthlyRent
          : multiply(property.rentalIncome, rate);
      setSelectedId(propertyId);
      onPropertySelect({
        ...buyVsRentInitialInputs,
        purchase: {
          ...buyVsRentInitialInputs.purchase,
          propertyPrice: multiply(property.purchasePrice, rate),
        },
        rental: { ...buyVsRentInitialInputs.rental, monthlyRent: rent, securityDeposit: rent },
      });
    } catch {
      if (selection.current === currentSelection)
        setConversionError(t('validation.currencyConversion'));
    }
  };

  if (isLoading) {
    return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" />
        {tc('loading')}
      </div>
    );
  }

  if (isError)
    return <QueryError message={tc('loadError')} onRetry={refetch} retrying={isFetching} />;

  if (!properties || properties.length === 0) {
    return null;
  }

  return (
    <div className="w-full">
      {conversionError && (
        <p role="alert" className="text-sm text-error">
          {conversionError}
        </p>
      )}
      <SearchableSelect
        className={className}
        aria-label={t('propertySelector.selectProperty')}
        placeholder={resolvedPlaceholder}
        searchPlaceholder={t('propertySelector.searchProperties')}
        noMatchText={t('propertySelector.noMatch')}
        value={selectedId}
        onValueChange={handlePropertySelect}
        disabled={conversion.isPending}
        options={properties.map(property => {
          const type = getPropertyTypeName(property.propertyType);
          return {
            value: String(property.id),
            label: property.name,
            keywords: [property.notes, property.address, type, property.currency],
            content: (
              <span className="flex min-w-0 flex-col gap-1">
                <span className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{property.name}</span>
                  <span className="rounded bg-primary/10 px-1.5 py-0.5 text-xs text-primary">
                    {type}
                  </span>
                </span>
                <span className="flex flex-wrap items-center gap-2 text-xs text-text-secondary">
                  <ConvertedAmount
                    amount={decimalValue(property, 'purchasePrice') ?? property.purchasePrice}
                    currency={property.currency || baseCurrency}
                    inline
                  />
                  {property.address && (
                    <>
                      <MapPin className="size-3 shrink-0" aria-hidden />
                      {property.address}
                    </>
                  )}
                </span>
              </span>
            ),
          };
        })}
      />
    </div>
  );
};

export default PropertySelector;
