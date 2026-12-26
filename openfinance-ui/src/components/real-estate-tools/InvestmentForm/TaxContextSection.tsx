import { useTranslation } from 'react-i18next';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { NumberInput } from '@/components/ui/NumberInput';
import { Label } from '@/components/ui/Label';
import {
  DEFAULT_RENTAL_TAX_CONTEXT,
  REGIME_LIMITS,
  type RentalTaxContext,
} from '@/types/realEstateTools';

interface TaxContextSectionProps {
  inputs?: RentalTaxContext;
  onUpdate: (field: keyof RentalTaxContext, value: number | null) => void;
}

export function TaxContextSection({ inputs, onUpdate }: TaxContextSectionProps) {
  const { t } = useTranslation('realEstate');
  const tax = { ...DEFAULT_RENTAL_TAX_CONTEXT, ...inputs };
  const amountFields = [
    'otherHouseholdIncome',
    'otherFurnishedReceipts',
    'otherUnfurnishedRent',
  ] as const;
  return (
    <Card className="mb-6">
      <CardHeader>
        <CardTitle>{t('taxContext.title')}</CardTitle>
        <p className="text-sm text-text-secondary [overflow-wrap:anywhere]">
          {t('taxContext.scope')}
        </p>
      </CardHeader>
      <CardContent className="space-y-4">
        <p className="text-sm">
          {t('taxContext.rates', {
            year: tax.incomeYear,
            threshold: REGIME_LIMITS.MICRO_BIC[tax.incomeYear],
          })}
        </p>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div className="space-y-2">
            <Label htmlFor="rental-income-year">{t('taxContext.incomeYear')}</Label>
            <select
              id="rental-income-year"
              value={tax.incomeYear}
              className="block w-full rounded border p-2 bg-background"
              onChange={event => onUpdate('incomeYear', Number(event.target.value))}
            >
              <option value={2026}>2026</option>
              <option value={2025}>2025</option>
            </select>
          </div>
          {amountFields.map(field => (
            <div className="space-y-2" key={field}>
              <Label
                htmlFor={`rental-tax-${field}`}
                help={field === 'otherHouseholdIncome' ? t('taxContext.incomeHelp') : undefined}
                descriptionId="rental-income-help"
              >
                {t(`taxContext.${field}`)}
              </Label>
              <NumberInput
                calculable
                id={`rental-tax-${field}`}
                aria-describedby={
                  field === 'otherHouseholdIncome' ? 'rental-income-help' : undefined
                }
                maxFractionDigits={2}
                min={0}
                value={tax[field] ?? ''}
                onChange={value =>
                  onUpdate(
                    field,
                    value === '' && field === 'otherHouseholdIncome' ? null : Number(value)
                  )
                }
              />
            </div>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">{t('taxContext.assumptions')}</p>
        <a
          className="text-link text-sm"
          href="https://www.impots.gouv.fr/particulier/location-meublee"
          target="_blank"
          rel="noreferrer"
        >
          {t('taxContext.sources')}
        </a>
      </CardContent>
    </Card>
  );
}
