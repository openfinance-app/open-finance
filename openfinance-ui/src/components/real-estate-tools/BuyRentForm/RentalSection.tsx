/**
 * RentalSection Component
 *
 * Rental parameters form section
 * Requirements: REQ-1.2.1
 */

import React from 'react';
import { Key, DollarSign, Shield, Trash2 } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/Card';
import { ParameterSection } from '@/components/real-estate-tools/ParameterSection';
import { NumberInput } from '@/components/ui/NumberInput';
import { Label } from '@/components/ui/Label';
import { Alert, AlertDescription } from '@/components/ui/Alert';
import { useTranslation } from 'react-i18next';
import type { RentalInputs, ValidationError } from '@/types/realEstateTools';

export interface RentalSectionProps {
  inputs: RentalInputs;
  errors: ValidationError[];
  onUpdate: (field: keyof RentalInputs, value: number) => void;
  isOpen: boolean;
  onToggle: () => void;
}

export const RentalSection: React.FC<RentalSectionProps> = ({
  inputs,
  errors,
  onUpdate,
  isOpen,
  onToggle,
}) => {
  const { t } = useTranslation('realEstate');

  const getFieldError = (field: string) => errors.find(e => e.field === `rental.${field}`)?.message;

  return (
    <Card padding="sm" className="min-w-0">
      <ParameterSection
        icon={Key}
        title={t('rentalSection.title')}
        isOpen={isOpen}
        onToggle={onToggle}
      >
        <CardContent className="space-y-4">
          <div className="space-y-4">
            {/* Rent */}
            <div className="space-y-2">
              <Label htmlFor="monthlyRent">{t('rentalSection.monthlyRent')}</Label>
              <NumberInput
                calculable
                id="monthlyRent"
                value={String(inputs.monthlyRent)}
                onChange={value => onUpdate('monthlyRent', parseFloat(value) || 0)}
                min={0}
              />
              {getFieldError('monthlyRent') && (
                <Alert variant="error" className="py-2">
                  <AlertDescription className="text-xs">
                    {getFieldError('monthlyRent')}
                  </AlertDescription>
                </Alert>
              )}
            </div>

            {/* Charges */}
            <div className="space-y-2">
              <Label htmlFor="monthlyCharges">{t('rentalSection.monthlyCharges')}</Label>
              <NumberInput
                calculable
                id="monthlyCharges"
                value={String(inputs.monthlyCharges)}
                onChange={value => onUpdate('monthlyCharges', parseFloat(value) || 0)}
                min={0}
              />
            </div>

            {/* Security Deposit */}
            <div className="space-y-2">
              <Label htmlFor="securityDeposit" className="flex items-center gap-2">
                <Key className="h-4 w-4" />
                {t('rentalSection.securityDeposit')}
              </Label>
              <NumberInput
                calculable
                id="securityDeposit"
                value={String(inputs.securityDeposit)}
                onChange={value => onUpdate('securityDeposit', parseFloat(value) || 0)}
                min={0}
              />
            </div>

            {/* Insurance */}
            <div className="space-y-2">
              <Label htmlFor="rentalInsurance" className="flex items-center gap-2">
                <Shield className="h-4 w-4" />
                {t('rentalSection.rentalInsurance')}
              </Label>
              <NumberInput
                calculable
                id="rentalInsurance"
                value={String(inputs.rentalInsurance)}
                onChange={value => onUpdate('rentalInsurance', parseFloat(value) || 0)}
                min={0}
              />
            </div>

            {/* Garbage Tax */}
            <div className="space-y-2">
              <Label htmlFor="rentalGarbageTax" className="flex items-center gap-2">
                <Trash2 className="h-4 w-4" />
                {t('rentalSection.garbageTax')}
              </Label>
              <NumberInput
                calculable
                id="rentalGarbageTax"
                value={String(inputs.garbageTax)}
                onChange={value => onUpdate('garbageTax', parseFloat(value) || 0)}
                min={0}
              />
            </div>

            <hr className="border-border" />

            {/* Initial Savings */}
            <div className="space-y-2">
              <Label
                htmlFor="initialSavings"
                help={t('rentalSection.autoAdjusted')}
                descriptionId="initialSavings-help"
                className="flex items-center gap-2"
              >
                <DollarSign className="h-4 w-4" />
                {t('rentalSection.initialSavings')}
              </Label>
              <NumberInput
                calculable
                id="initialSavings"
                aria-describedby="initialSavings-help"
                value={String(inputs.initialSavings)}
                onChange={value => onUpdate('initialSavings', parseFloat(value) || 0)}
                min={0}
                readOnly
                className="bg-muted"
              />
            </div>

            {/* Monthly Savings */}
            <div className="space-y-2">
              <Label
                htmlFor="monthlySavings"
                help={t('rentalSection.calculatedFromGap')}
                descriptionId="monthlySavings-help"
                className="flex items-center gap-2"
              >
                <DollarSign className="h-4 w-4" />
                {t('rentalSection.monthlySavings')}
              </Label>
              <NumberInput
                calculable
                id="monthlySavings"
                aria-describedby="monthlySavings-help"
                value={String(inputs.monthlySavings)}
                onChange={value => onUpdate('monthlySavings', parseFloat(value) || 0)}
                min={0}
                readOnly
                className="bg-muted"
              />
            </div>
          </div>
        </CardContent>
      </ParameterSection>
    </Card>
  );
};

export default RentalSection;
