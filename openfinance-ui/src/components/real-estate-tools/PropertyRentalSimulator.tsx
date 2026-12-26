import { ValidatedForm } from '@/components/ui/ValidatedForm';
import { decimalValue } from '@/utils/exact-decimal';
import React from 'react';
import { isInvestmentInputs } from '@/validators/simulationShape';
import { Calculator, ArrowLeft, RefreshCw } from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { ACCORDION_SYNC_BREAKPOINT } from '@/constants/breakpoints';
import { Card } from '@/components/ui/Card';
import { Alert, AlertDescription } from '@/components/ui/Alert';
import { PageHeader } from '@/components/layout/PageHeader';
import { useTranslation } from 'react-i18next';
import { useRentalSimulator } from '@/hooks/useRentalSimulator';
import { useSimulationStorage } from '@/hooks/useSimulationStorage';
import { SimulationHeader } from './SimulationHeader';
import { SharedParametersPanel } from './SharedParametersPanel';
import { PropertySection } from './InvestmentForm/PropertySection';
import { RevenueSection } from './InvestmentForm/RevenueSection';
import { ExpensesSection } from './InvestmentForm/ExpensesSection';
import { RegimeComparisonGrid } from './RegimeComparisonGrid';
import { TaxContextSection } from '@/components/real-estate-tools/InvestmentForm/TaxContextSection';
import type { SharedPropertyData } from '@/types/realEstateTools';
import { RENTAL_SIMULATION_CURRENCY } from '@/types/realEstateTools';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';

export interface PropertyRentalSimulatorProps {
  sharedData?: SharedPropertyData;
  onNavigateBack?: () => void;
}

export const PropertyRentalSimulator: React.FC<PropertyRentalSimulatorProps> = ({
  sharedData,
  onNavigateBack,
}) => {
  const { t } = useTranslation('realEstate');
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [legacyCurrency, setLegacyCurrency] = React.useState(false);
  const [simulationName, setSimulationName] = React.useState('');
  const [propertyOpen, setPropertyOpen] = React.useState(true);
  const [revenueOpen, setRevenueOpen] = React.useState(true);
  const [expensesOpen, setExpensesOpen] = React.useState(true);
  const inputsForm = React.useRef<HTMLFormElement>(null);
  const [inputVersion, setInputVersion] = React.useState(0);
  const [priceTouched, setPriceTouched] = React.useState(false);
  const [resultsCollapseCount, setResultsCollapseCount] = React.useState(0);
  const baseCurrency = RENTAL_SIMULATION_CURRENCY;

  const {
    inputs,
    results,
    isCalculating,
    errors,
    canCalculate,
    recommendedRegime,
    eligibleRegimes,
    updatePropertyInput,
    updateRevenueInput,
    updateExpenseInput,
    updateTaxInput,
    calculate,
    reset,
    setInputs,
    getRegimeResult,
    isRegimeEligible,
  } = useRentalSimulator(sharedData);

  const storage = useSimulationStorage();
  const {
    simulations,
    saveSimulation,
    loadSimulation,
    deleteSimulation,
    hasSimulationWithName,
    error: storageError,
    isSaving,
  } = storage;

  const generalErrors = errors.filter(e => e.field === 'general' || e.field.startsWith('credit.'));
  const expandInputs = () => {
    setPropertyOpen(true);
    setRevenueOpen(true);
    setExpensesOpen(true);
  };
  const resetDraft = (loaded: boolean) => {
    setPriceTouched(loaded);
    setInputVersion(previous => previous + 1);
    setLoadError(null);
    expandInputs();
  };

  const handleSaveSimulation = async () => {
    if (!simulationName.trim() || !canCalculate || !inputsForm.current?.reportValidity()) return;
    const success = await saveSimulation(simulationName, 'rental_investment', inputs);
    if (success) setSimulationName('');
  };

  const handleLoadSimulation = (id: string) => {
    const simulation = loadSimulation(id);
    if (simulation?.metadata.type === 'rental_investment' && isInvestmentInputs(simulation.data)) {
      setInputs(simulation.data);
      resetDraft(true);
      setLegacyCurrency(simulation.data.currency !== 'EUR');
    } else {
      setLoadError(t('validation.invalidSimulation'));
    }
  };

  const handleCalculate = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    setPriceTouched(true);
    if (!canCalculate) {
      expandInputs();
      return;
    }
    calculate();
    setPropertyOpen(false);
    setRevenueOpen(false);
    setExpensesOpen(false);
    setResultsCollapseCount(c => c + 1);
  };

  const toggleProperty = () => {
    setPropertyOpen(p => {
      const n = !p;
      if (window.innerWidth >= ACCORDION_SYNC_BREAKPOINT) {
        setRevenueOpen(n);
        setExpensesOpen(n);
      }
      return n;
    });
  };

  const toggleRevenue = () => {
    setRevenueOpen(p => {
      const n = !p;
      if (window.innerWidth >= ACCORDION_SYNC_BREAKPOINT) {
        setPropertyOpen(n);
        setExpensesOpen(n);
      }
      return n;
    });
  };

  const toggleExpenses = () => {
    setExpensesOpen(p => {
      const n = !p;
      if (window.innerWidth >= ACCORDION_SYNC_BREAKPOINT) {
        setPropertyOpen(n);
        setRevenueOpen(n);
      }
      return n;
    });
  };

  return (
    <div className="container mx-auto xl:px-4 xl:py-8 max-w-7xl">
      <PageHeader title={t('rentalSimulator.title')} help={t('rentalSimulator.description')} />
      {storageError && (
        <Alert variant="error" role="alert" className="mb-4">
          <AlertDescription>{storageError}</AlertDescription>
        </Alert>
      )}

      <p className="text-sm text-muted-foreground mb-6">{t('rentalSimulator.currencyNotice')}</p>
      {loadError && (
        <Alert variant="error">
          <AlertDescription>{loadError}</AlertDescription>
        </Alert>
      )}
      {legacyCurrency && (
        <Alert>
          <AlertDescription>{t('rentalSimulator.legacyCurrency')}</AlertDescription>
        </Alert>
      )}
      {/* Back Button */}
      {onNavigateBack && (
        <Button variant="outline" onClick={onNavigateBack} className="mb-6">
          <ArrowLeft className="mr-2 h-4 w-4" />
          {t('rentalSimulator.backToComparator')}
        </Button>
      )}

      {/* Shared Data Panel */}
      {sharedData && (
        <SharedParametersPanel
          sharedData={{
            ...sharedData,
            totalPrice: inputs.property.totalPrice,
            credit: inputs.credit,
            propertyTax: inputs.expenses.propertyTax,
            coOwnershipCharges: inputs.expenses.nonRecoverableCharges,
          }}
        />
      )}

      {/* Simulation Header */}
      <div className="mb-6">
        <SimulationHeader
          storage={storage}
          simulationType="rental_investment"
          simulationName={simulationName}
          onNameChange={setSimulationName}
          onSave={handleSaveSimulation}
          onLoad={handleLoadSimulation}
          onDelete={deleteSimulation}
          simulations={simulations}
          canSave={
            !isSaving &&
            canCalculate &&
            !hasSimulationWithName(simulationName) &&
            simulationName.trim().length > 0
          }
        />
      </div>

      {/* Error Alerts */}
      {generalErrors.length > 0 && (
        <Alert variant="error" className="mb-6">
          <AlertDescription>{generalErrors.map(e => e.message).join(', ')}</AlertDescription>
        </Alert>
      )}

      {/* Summary Card */}
      <Card className="record-card @container p-4 bg-muted/50 mb-6">
        <div className="grid grid-cols-2 @max-[14rem]:grid-cols-1 @min-[40rem]:grid-cols-4 gap-4 text-sm">
          <div>
            <p className="text-muted-foreground">{t('rentalSimulator.totalPrice')}</p>
            <p className="font-semibold">
              <ConvertedAmount
                amount={decimalValue(inputs.property, 'totalPrice') ?? inputs.property.totalPrice}
                currency={baseCurrency}
                inline
              />
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">{t('rentalSimulator.monthlyRent')}</p>
            <p className="font-semibold">
              <ConvertedAmount
                amount={decimalValue(inputs.revenue, 'monthlyRent') ?? inputs.revenue.monthlyRent}
                currency={baseCurrency}
                inline
              />
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">{t('rentalSimulator.creditPayment')}</p>
            <p className="font-semibold">
              <ConvertedAmount
                amount={
                  decimalValue(inputs.credit, 'monthlyPayment') ?? inputs.credit.monthlyPayment
                }
                currency={baseCurrency}
                inline
              />
              /{t('comparison.perMonth')}
            </p>
          </div>
          <div>
            <p className="text-muted-foreground">{t('rentalSimulator.eligibleRegimes')}</p>
            <p className="font-semibold">{eligibleRegimes.length}/4</p>
          </div>
        </div>
      </Card>

      <ValidatedForm
        key={inputVersion}
        ref={inputsForm}
        onSubmit={handleCalculate}
        onInvalidCapture={event => {
          const input = event.target;
          if (input instanceof HTMLElement && input.closest('[inert]')) {
            expandInputs();
            requestAnimationFrame(() =>
              inputsForm.current?.querySelector<HTMLElement>(':invalid')?.focus()
            );
          }
        }}
      >
        {/* Input Sections Grid — individually collapsible, synced on desktop */}
        <div className="grid grid-cols-1 xl:grid-cols-3 gap-6 mb-6">
          <PropertySection
            inputs={inputs.property}
            errors={errors.filter(
              e =>
                e.field.startsWith('property.') &&
                (priceTouched ||
                  e.field !== 'property.totalPrice' ||
                  inputs.property.totalPrice !== 0)
            )}
            onPriceBlur={() => setPriceTouched(true)}
            onUpdate={updatePropertyInput}
            isOpen={propertyOpen}
            onToggle={toggleProperty}
          />

          <RevenueSection
            inputs={inputs.revenue}
            errors={errors.filter(e => e.field.startsWith('revenue.'))}
            onUpdate={updateRevenueInput}
            isOpen={revenueOpen}
            onToggle={toggleRevenue}
          />

          <ExpensesSection
            inputs={inputs.expenses}
            errors={errors.filter(e => e.field.startsWith('expenses.'))}
            onUpdate={updateExpenseInput}
            isOpen={expensesOpen}
            onToggle={toggleExpenses}
          />
        </div>

        <TaxContextSection inputs={inputs.tax} onUpdate={updateTaxInput} />

        {/* Action Buttons */}
        <div className="flex flex-col sm:flex-row sm:flex-wrap gap-4 justify-center mb-8">
          <Button size="lg" type="submit" disabled={isCalculating} className="min-w-[200px]">
            {isCalculating ? (
              <>
                <div className="mr-2 h-4 w-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                {t('rentalSimulator.calculating')}
              </>
            ) : (
              <>
                <Calculator className="mr-2 h-4 w-4" />
                {t('rentalSimulator.calculateAllRegimes')}
              </>
            )}
          </Button>

          <Button
            variant="outline"
            size="lg"
            type="button"
            onClick={() => {
              reset();
              resetDraft(false);
              setLegacyCurrency(false);
            }}
            disabled={isCalculating}
          >
            <RefreshCw className="mr-2 h-4 w-4" />
            {t('rentalSimulator.reset')}
          </Button>
        </div>
      </ValidatedForm>
      {/* Results — shown inline below inputs */}
      {results && (
        <RegimeComparisonGrid
          results={results}
          recommendedRegime={recommendedRegime}
          eligibleRegimes={eligibleRegimes}
          getRegimeResult={getRegimeResult}
          isRegimeEligible={isRegimeEligible}
          forceCollapse={resultsCollapseCount}
        />
      )}
    </div>
  );
};

export default PropertyRentalSimulator;
