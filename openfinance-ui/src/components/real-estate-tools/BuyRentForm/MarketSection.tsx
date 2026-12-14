/**
 * MarketSection Component
 *
 * Market evolution parameters form section
 * Requirements: REQ-1.3.1
 */

import React from 'react';
import { TrendingUp, Percent, Euro } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { ParameterSection } from '@/components/real-estate-tools/ParameterSection';
import { NumberInput } from '@/components/ui/NumberInput';
import { Label } from '@/components/ui/Label';
import { Alert, AlertDescription } from '@/components/ui/Alert';
import { useTranslation } from 'react-i18next';
import type { MarketInputs, ValidationError } from '@/types/realEstateTools';

export interface MarketSectionProps {
  inputs: MarketInputs;
  errors: ValidationError[];
  onUpdate: (field: keyof MarketInputs, value: number) => void;
  isOpen: boolean;
  onToggle: () => void;
}

export const MarketSection: React.FC<MarketSectionProps> = ({
  inputs,
  errors,
  onUpdate,
  isOpen,
  onToggle,
}) => {
  const { t } = useTranslation('realEstate');

  const getFieldError = (field: string) => errors.find(e => e.field === `market.${field}`)?.message;

  return (
    <Card padding="sm" className="min-w-0">
      <ParameterSection
        icon={TrendingUp}
        title={t('marketSection.title')}
        isOpen={isOpen}
        onToggle={onToggle}
      >
        <CardContent className="space-y-4">
          <div className="space-y-4">
            {/* Price Evolution */}
            <div className="space-y-2">
              <Label
                help={t('marketSection.priceEvolutionHelp')}
                descriptionId="priceEvolution-help"
                htmlFor="priceEvolution"
                className="flex items-center gap-2"
              >
                <TrendingUp className="h-4 w-4" />
                {t('marketSection.priceEvolution')}
              </Label>
              <NumberInput
                id="priceEvolution"
                aria-describedby="priceEvolution-help"
                value={String(inputs.priceEvolution)}
                onChange={value => onUpdate('priceEvolution', parseFloat(value) || 0)}
                min={-50}
                max={50}
              />

              {getFieldError('priceEvolution') && (
                <Alert variant="error" className="py-2">
                  <AlertDescription className="text-xs">
                    {getFieldError('priceEvolution')}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            {/* Rent Evolution */}
            <div className="space-y-2">
              <Label
                help={t('marketSection.rentEvolutionHelp')}
                descriptionId="rentEvolution-help"
                htmlFor="rentEvolution"
                className="flex items-center gap-2"
              >
                <TrendingUp className="h-4 w-4" />
                {t('marketSection.rentEvolution')}
              </Label>
              <NumberInput
                id="rentEvolution"
                aria-describedby="rentEvolution-help"
                value={String(inputs.rentEvolution)}
                onChange={value => onUpdate('rentEvolution', parseFloat(value) || 0)}
                min={-50}
                max={50}
              />

              {getFieldError('rentEvolution') && (
                <Alert variant="error" className="py-2">
                  <AlertDescription className="text-xs">
                    {getFieldError('rentEvolution')}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            {/* Investment Return */}
            <div className="space-y-2">
              <Label
                help={t('marketSection.investmentReturnHelp')}
                descriptionId="investmentReturn-help"
                htmlFor="investmentReturn"
                className="flex items-center gap-2"
              >
                <Percent className="h-4 w-4" />
                {t('marketSection.investmentReturn')}
              </Label>
              <NumberInput
                id="investmentReturn"
                aria-describedby="investmentReturn-help"
                value={String(inputs.investmentReturn)}
                onChange={value => onUpdate('investmentReturn', parseFloat(value) || 0)}
                min={-20}
                max={50}
              />

              {getFieldError('investmentReturn') && (
                <Alert variant="error" className="py-2">
                  <AlertDescription className="text-xs">
                    {getFieldError('investmentReturn')}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            {/* Inflation */}
            <div className="space-y-2">
              <Label
                help={t('marketSection.inflationHelp')}
                descriptionId="inflation-help"
                htmlFor="inflation"
                className="flex items-center gap-2"
              >
                <Euro className="h-4 w-4" />
                {t('marketSection.inflation')}
              </Label>
              <NumberInput
                id="inflation"
                aria-describedby="inflation-help"
                value={String(inputs.inflation)}
                onChange={value => onUpdate('inflation', parseFloat(value) || 0)}
                min={-10}
                max={50}
              />

              {getFieldError('inflation') && (
                <Alert variant="error" className="py-2">
                  <AlertDescription className="text-xs">
                    {getFieldError('inflation')}
                  </AlertDescription>
                </Alert>
              )}
            </div>
          </div>
        </CardContent>
      </ParameterSection>
    </Card>
  );
};

export default MarketSection;
