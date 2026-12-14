/**
 * ResaleSection Component
 *
 * Resale target parameters form section
 * Requirements: REQ-1.4.1
 */

import React from 'react';
import { Target, Calendar, DollarSign, Percent } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { ParameterSection } from '@/components/real-estate-tools/ParameterSection';
import { NumberInput } from '@/components/ui/NumberInput';
import { Label } from '@/components/ui/Label';
import { Alert, AlertDescription } from '@/components/ui/Alert';
import { Badge } from '@/components/ui/Badge';
import { useTranslation } from 'react-i18next';
import type { ResaleInputs, ValidationError } from '@/types/realEstateTools';

export interface ResaleSectionProps {
  inputs: ResaleInputs;
  loanDuration: number;
  errors: ValidationError[];
  onUpdate: (field: keyof ResaleInputs, value: number) => void;
  isValid: boolean;
  isOpen: boolean;
  onToggle: () => void;
}

export const ResaleSection: React.FC<ResaleSectionProps> = ({
  inputs,
  loanDuration,
  errors,
  onUpdate,
  isValid,
  isOpen,
  onToggle,
}) => {
  const { t } = useTranslation('realEstate');

  const getFieldError = (field: string) => errors.find(e => e.field === `resale.${field}`)?.message;

  return (
    <Card padding="sm" className="min-w-0">
      <ParameterSection
        icon={Target}
        title={t('resaleSection.title')}
        isOpen={isOpen}
        onToggle={onToggle}
      >
        <CardContent className="space-y-4">
          {/* Validation Badge */}
          {!isValid && (
            <Alert variant="warning" className="py-2">
              <AlertDescription className="text-xs">
                {t('resaleSection.warningYearExceedsLoan', { loanDuration })}
              </AlertDescription>
            </Alert>
          )}

          <div className="space-y-4">
            {/* Target Year */}
            <div className="space-y-2">
              <Label htmlFor="targetYear" className="flex items-center gap-2">
                <Calendar className="h-4 w-4" />
                {t('resaleSection.targetYear')}
                {isValid && (
                  <Badge variant="success" className="text-xs">
                    {t('resaleSection.valid')}
                  </Badge>
                )}
              </Label>
              <NumberInput
                id="targetYear"
                aria-describedby="targetYear-help"
                value={String(inputs.targetYear)}
                onChange={value => onUpdate('targetYear', parseInt(value, 10) || 1)}
                min={1}
                max={loanDuration}
                className={!isValid ? 'border-warning' : ''}
              />

              <p className="text-xs text-text-secondary" id="targetYear-help">
                {t('resaleSection.targetYearHelp', { loanDuration })}
              </p>
              {getFieldError('targetYear') && (
                <Alert variant="error" className="py-2">
                  <AlertDescription className="text-xs">
                    {getFieldError('targetYear')}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            {/* Desired Profit */}
            <div className="space-y-2">
              <Label
                help={t('resaleSection.desiredProfitHelp')}
                descriptionId="desiredProfit-help"
                htmlFor="desiredProfit"
                className="flex items-center gap-2"
              >
                <DollarSign className="h-4 w-4" />
                {t('resaleSection.desiredProfit')}
              </Label>
              <NumberInput
                calculable
                id="desiredProfit"
                aria-describedby="desiredProfit-help"
                value={String(inputs.desiredProfit)}
                onChange={value => onUpdate('desiredProfit', parseFloat(value) || 0)}
                min={0}
              />
            </div>

            {/* Resale Fees */}
            <div className="space-y-2">
              <Label
                help={t('resaleSection.resaleFeesHelp')}
                descriptionId="resaleFeesPercent-help"
                htmlFor="resaleFeesPercent"
                className="flex items-center gap-2"
              >
                <Percent className="h-4 w-4" />
                {t('resaleSection.resaleFees')}
              </Label>
              <NumberInput
                id="resaleFeesPercent"
                aria-describedby="resaleFeesPercent-help"
                value={String(inputs.resaleFeesPercent)}
                onChange={value => onUpdate('resaleFeesPercent', parseFloat(value) || 0)}
                min={0}
                max={100}
              />

              {getFieldError('resaleFeesPercent') && (
                <Alert variant="error" className="py-2">
                  <AlertDescription className="text-xs">
                    {getFieldError('resaleFeesPercent')}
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

export default ResaleSection;
