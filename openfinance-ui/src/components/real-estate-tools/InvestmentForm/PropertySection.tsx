import { decimalValue } from '@/utils/exact-decimal';
/**
 * PropertySection Component
 *
 * Investment property parameters
 * Requirements: REQ-2.1.x
 */

import React from 'react';
import { Building2, Sofa } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { ParameterSection } from '@/components/real-estate-tools/ParameterSection';
import { NumberInput } from '@/components/ui/NumberInput';
import { Label } from '@/components/ui/Label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
import { useTranslation } from 'react-i18next';
import type {
  InvestmentPropertyInputs,
  ValidationError,
  FurnishingType,
} from '@/types/realEstateTools';
import { RENTAL_SIMULATION_CURRENCY } from '@/types/realEstateTools';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';

export interface PropertySectionProps {
  inputs: InvestmentPropertyInputs;
  errors: ValidationError[];
  onUpdate: (field: keyof InvestmentPropertyInputs, value: string | number) => void;
  onPriceBlur?: () => void;
  isOpen: boolean;
  onToggle: () => void;
}

export const PropertySection: React.FC<PropertySectionProps> = ({
  inputs,
  errors,
  onUpdate,
  onPriceBlur,
  isOpen,
  onToggle,
}) => {
  const baseCurrency = RENTAL_SIMULATION_CURRENCY;
  const { t } = useTranslation('realEstate');

  const getFieldError = (field: string) =>
    errors.find(e => e.field === `property.${field}`)?.message;

  const showPriceHelp = inputs.totalPrice === 0 && !getFieldError('totalPrice');
  const furnishingOptions: { value: FurnishingType; label: string; price: number }[] = [
    { value: 'unfurnished', label: t('propertySection.unfurnished'), price: 0 },
    { value: 'basic', label: t('propertySection.basic'), price: 5000 },
    { value: 'standard', label: t('propertySection.standard'), price: 10000 },
    { value: 'luxury', label: t('propertySection.luxury'), price: 20000 },
  ];

  return (
    <Card padding="sm" className="min-w-0">
      <ParameterSection
        icon={Building2}
        title={t('propertySection.title')}
        isOpen={isOpen}
        onToggle={onToggle}
      >
        <CardContent className="space-y-4">
          {/* Total Price */}
          <div className="space-y-2">
            <Label htmlFor="totalPrice">{t('propertySection.totalPrice')}</Label>
            <NumberInput
              calculable
              id="totalPrice"
              onBlur={onPriceBlur}
              aria-describedby={showPriceHelp ? 'rental-price-help' : undefined}
              error={getFieldError('totalPrice')}
              value={String(inputs.totalPrice)}
              onChange={value => onUpdate('totalPrice', parseFloat(value) || 0)}
              min={0}
            />
            {showPriceHelp && (
              <p id="rental-price-help" className="text-sm text-text-secondary">
                {t('rentalPriceHelp')}
              </p>
            )}
          </div>

          {/* Furnishing Type */}
          <div className="space-y-2">
            <Label htmlFor="furnishingType" className="flex items-center gap-2">
              <Sofa className="h-4 w-4" />
              {t('propertySection.furnishingType')}
            </Label>
            <Select
              value={inputs.furnishingType}
              onValueChange={value => onUpdate('furnishingType', value as FurnishingType)}
            >
              <SelectTrigger id="furnishingType">
                <SelectValue placeholder={t('propertySection.selectFurnishingType')} />
              </SelectTrigger>
              <SelectContent>
                {furnishingOptions.map(option => (
                  <SelectItem key={option.value} value={option.value}>
                    {option.label} (+
                    <ConvertedAmount
                      amount={decimalValue(option, 'price') ?? option.price}
                      currency={baseCurrency}
                      inline
                    />
                    )
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {/* Furniture Value */}
          <div className="space-y-2">
            <Label htmlFor="furnitureValue">{t('propertySection.furnitureValue')}</Label>
            <NumberInput
              calculable
              id="furnitureValue"
              error={getFieldError('furnitureValue')}
              aria-describedby="furnitureValue-help"
              value={String(inputs.furnitureValue)}
              onChange={value => onUpdate('furnitureValue', parseFloat(value) || 0)}
              min={0}
              readOnly={inputs.furnishingType !== 'unfurnished'}
              className={inputs.furnishingType !== 'unfurnished' ? 'bg-muted' : ''}
            />
            <p className="text-xs text-text-secondary" id="furnitureValue-help">
              {inputs.furnishingType === 'unfurnished'
                ? t('propertySection.freeInputUnfurnished')
                : t('propertySection.autoCalculated')}
            </p>
          </div>

          {/* Investment Total */}
          <div className="pt-2 border-t">
            <p className="text-sm text-muted-foreground">{t('propertySection.totalInvestment')}</p>
            <p className="text-lg font-semibold text-primary">
              <ConvertedAmount
                amount={inputs.totalPrice + inputs.furnitureValue}
                currency={baseCurrency}
                inline
              />
            </p>
          </div>
        </CardContent>
      </ParameterSection>
    </Card>
  );
};

export default PropertySection;
