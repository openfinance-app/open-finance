import { MonetaryChart } from '@/components/ui/MonetaryChart';
import { useReportingCalendar } from '@/hooks/useReportingCalendar';
import { decimalValue, decimalField } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';
import { useCallback } from 'react';
import { Trans, useTranslation } from 'react-i18next';
import { useFinancialFreedom } from '@/hooks/useFinancialFreedom';
import { useUserFinancialData } from '@/hooks/useUserFinancialData';
import { useAuthContext } from '@/context/AuthContext';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { CalculatorActions } from '@/components/ui/CalculatorActions';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';

import { NumberInput } from '@/components/ui/NumberInput';
import { Label } from '@/components/ui/Label';
import { Button } from '@/components/ui/Button';
import { Slider } from '@/components/ui/Slider';
import { Switch } from '@/components/ui/Switch';
import { Progress } from '@/components/ui/Progress';
import { ProgressChart } from './ProgressChart';
import { TimelineProjection } from './TimelineProjection';
import { SensitivityAnalysis } from './SensitivityAnalysis';
import { AlertCircle, CheckCircle, RefreshCw, Database } from 'lucide-react';
import type { FreedomCalculatorResult, SavingsLongevityResult } from '@/types/calculator';

interface FinancialFreedomCalculatorProps {
  className?: string;
}

/**
 * Financial Freedom Calculator main component
 */
export function FinancialFreedomCalculator({ className }: FinancialFreedomCalculatorProps) {
  const { baseCurrency } = useAuthContext();
  const { t } = useTranslation('tools');
  const {
    input,
    result,
    longevityResult,
    isLoading,
    error,
    updateInput,
    resetInputs,
    calculateLocal,
  } = useFinancialFreedom();

  // Fetch user's actual financial data
  const {
    data: userData,
    isLoading: isLoadingUserData,
    error: userDataError,
    refetch: _refetchUserData,
  } = useUserFinancialData();

  // Handler to populate form with user's actual data
  const handleUseActualData = useCallback(() => {
    if (userData) {
      updateInput('currentSavings', decimalField(userData, 'totalSavings'));
      updateInput('monthlyExpenses', decimalField(userData, 'averageMonthlyExpenses'));
    }
  }, [userData, updateInput]);

  const handleCalculate = useCallback(() => {
    calculateLocal();
  }, [calculateLocal]);

  return (
    <div className={className}>
      <Card
        className="p-4 sm:p-6"
        role="region"
        aria-label={t('financialFreedom.calculator.title')}
      >
        <CardContent>
          <div className="space-y-6">
            <CalculatorInputForm
              input={input}
              onChange={updateInput}
              onCalculate={handleCalculate}
              onReset={resetInputs}
              isLoading={isLoading}
              error={error}
              userData={userData}
              isLoadingUserData={isLoadingUserData}
              userDataError={userDataError}
              onUseActualData={handleUseActualData}
              currency={userData?.currency || baseCurrency}
            />

            {result && (
              <FreedomResults
                result={result}
                longevityResult={longevityResult}
                currency={userData?.currency || baseCurrency}
              />
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

/**
 * Calculator input form
 */
interface CalculatorInputFormProps {
  input: {
    currentSavings: number | string;
    monthlyExpenses: number | string;
    expectedAnnualReturn: number;
    monthlyContribution?: number | string;
    withdrawalRate?: number;
    inflationRate?: number;
    adjustForInflation?: boolean;
  };
  onChange: (key: any, value: any) => void;
  onCalculate: () => void;
  onReset: () => void;
  isLoading: boolean;
  error: string | null;
  currency: string;
  userData?: {
    totalSavings: number;
    averageMonthlyExpenses: number;
    currency: string;
  } | null;
  isLoadingUserData?: boolean;
  userDataError?: string | null;
  onUseActualData?: () => void;
}

function CalculatorInputForm({
  input,
  onChange,
  onCalculate,
  onReset,
  isLoading,
  error,
  currency,
  userData,
  isLoadingUserData,
  userDataError,
  onUseActualData,
}: CalculatorInputFormProps) {
  const { t } = useTranslation('tools');
  return (
    <div className="space-y-6">
      {error && (
        <div
          role="alert"
          className="flex items-center gap-2 p-3 text-sm text-destructive bg-destructive/10 border border-destructive/20 rounded-md"
        >
          <AlertCircle className="h-4 w-4" />
          {error}
        </div>
      )}

      {/* Use Actual Data Button */}
      {userData && onUseActualData && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border pb-4">
          <div className="min-w-0 flex-[1_1_14rem]">
            <p className="text-sm font-medium text-text-primary mb-1">
              {t('financialFreedom.calculator.useActualData.title')}
            </p>
            <p className="text-xs text-muted-foreground">
              <Trans
                t={t}
                i18nKey="financialFreedom.calculator.useActualData.description"
                components={{
                  savings: (
                    <ConvertedAmount
                      amount={decimalValue(userData, 'totalSavings') ?? userData.totalSavings}
                      currency={userData.currency || currency}
                      inline
                    />
                  ),
                  expenses: (
                    <ConvertedAmount
                      amount={
                        decimalValue(userData, 'averageMonthlyExpenses') ??
                        userData.averageMonthlyExpenses
                      }
                      currency={userData.currency || currency}
                      inline
                    />
                  ),
                }}
              />
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            onClick={onUseActualData}
            disabled={isLoadingUserData}
            className="w-full sm:w-auto"
          >
            <Database className="mr-2 h-4 w-4" />
            {t('financialFreedom.calculator.useActualData.button')}
          </Button>
        </div>
      )}

      {isLoadingUserData && (
        <div className="flex items-center gap-2 p-3 text-sm text-primary bg-primary/10 rounded-md">
          <RefreshCw className="h-4 w-4 animate-spin" />
          {t('financialFreedom.calculator.loadingData')}
        </div>
      )}

      {userDataError && (
        <div
          role="alert"
          className="flex items-center gap-2 p-3 text-sm text-destructive bg-destructive/10 rounded-md"
        >
          <AlertCircle className="h-4 w-4" />
          {t('financialFreedom.calculator.dataLoadError')}
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
        {/* Current Savings */}
        <div className="space-y-2">
          <Label htmlFor="currentSavings" className="flex min-h-6 items-center">
            {t('financialFreedom.calculator.fields.currentSavings.label')}
          </Label>
          <NumberInput
            calculable
            id="currentSavings"
            aria-describedby="currentSavings-help"
            value={String(input.currentSavings)}
            onChange={val => onChange('currentSavings', val || '0')}
            placeholder="50000"
          />
          <p className="text-xs text-text-secondary" id="currentSavings-help">
            {t('financialFreedom.calculator.fields.currentSavings.description')}
          </p>
        </div>

        {/* Monthly Expenses */}
        <div className="space-y-2">
          <Label htmlFor="monthlyExpenses" className="flex min-h-6 items-center">
            {t('financialFreedom.calculator.fields.monthlyExpenses.label')}
          </Label>
          <NumberInput
            calculable
            id="monthlyExpenses"
            aria-describedby="monthlyExpenses-help"
            value={String(input.monthlyExpenses)}
            onChange={val => onChange('monthlyExpenses', val || '0')}
            placeholder="2500"
          />
          <p className="text-xs text-text-secondary" id="monthlyExpenses-help">
            {t('financialFreedom.calculator.fields.monthlyExpenses.description')}
          </p>
        </div>

        {/* Expected Return */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <Label
              help={t('financialFreedom.calculator.fields.expectedReturn.description')}
              descriptionId="expectedReturn-help"
              htmlFor="expectedReturn"
            >
              {t('financialFreedom.calculator.fields.expectedReturn.label')}
            </Label>{' '}
            <a
              href="https://en.wikipedia.org/wiki/Compound_interest"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link inline-flex items-center text-xs"
            >
              {t('financialFreedom.calculator.fields.expectedReturn.learnMore')}
            </a>
          </div>
          <NumberInput
            id="expectedReturn"
            aria-describedby="expectedReturn-help"
            value={String(input.expectedAnnualReturn)}
            onChange={val => onChange('expectedAnnualReturn', parseFloat(val) || 0)}
            placeholder="7"
          />
          <Slider
            aria-label={t('financialFreedom.calculator.fields.expectedReturn.label')}
            aria-describedby="expectedReturn-help"
            aria-valuetext={`${formatDecimal(input.expectedAnnualReturn, 1)}%`}
            value={[input.expectedAnnualReturn]}
            onValueChange={([value]) => onChange('expectedAnnualReturn', value)}
            min={-10}
            max={30}
            step={0.5}
            className="mt-2"
          />
        </div>

        {/* Monthly Contribution */}
        <div className="space-y-2">
          <Label htmlFor="monthlyContribution" className="flex min-h-6 items-center">
            {t('financialFreedom.calculator.fields.monthlyContribution.label')}
          </Label>
          <NumberInput
            calculable
            id="monthlyContribution"
            aria-describedby="monthlyContribution-help"
            value={String(input.monthlyContribution ?? 0)}
            onChange={val => onChange('monthlyContribution', val || '0')}
            placeholder="500"
          />
          <p className="text-xs text-text-secondary" id="monthlyContribution-help">
            {t('financialFreedom.calculator.fields.monthlyContribution.description')}
          </p>
        </div>

        {/* Withdrawal Rate */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <Label
              help={t('financialFreedom.calculator.fields.withdrawalRate.description')}
              descriptionId="withdrawalRate-help"
              htmlFor="withdrawalRate"
            >
              {t('financialFreedom.calculator.fields.withdrawalRate.label')}
            </Label>{' '}
            <a
              href="https://en.wikipedia.org/wiki/Trinity_study"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link inline-flex items-center text-xs"
            >
              {t('financialFreedom.calculator.fields.withdrawalRate.learnMore')}
            </a>
          </div>
          <NumberInput
            id="withdrawalRate"
            aria-describedby="withdrawalRate-help"
            value={String(input.withdrawalRate ?? 4)}
            onChange={val => onChange('withdrawalRate', val === '' ? 4 : Number(val))}
            placeholder="4"
          />
          <Slider
            aria-label={t('financialFreedom.calculator.fields.withdrawalRate.label')}
            aria-describedby="withdrawalRate-help"
            aria-valuetext={`${formatDecimal(input.withdrawalRate ?? 4, 1)}%`}
            value={[input.withdrawalRate ?? 4]}
            onValueChange={([value]) => onChange('withdrawalRate', value)}
            min={2}
            max={10}
            step={0.5}
            className="mt-2"
          />
        </div>

        {/* Inflation Adjustment */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
            <Label
              help={t('financialFreedom.calculator.fields.inflationRate.description')}
              descriptionId="inflationRate-help"
              htmlFor="inflationRate"
            >
              {t('financialFreedom.calculator.fields.inflationRate.label')}
            </Label>{' '}
            <a
              href="https://en.wikipedia.org/wiki/Real_versus_nominal_value_(economics)"
              target="_blank"
              rel="noopener noreferrer"
              className="text-link inline-flex items-center text-xs"
            >
              {t('financialFreedom.calculator.fields.inflationRate.learnMore')}
            </a>
          </div>
          <NumberInput
            id="inflationRate"
            aria-describedby="inflationRate-help"
            value={String(input.inflationRate ?? 2.5)}
            onChange={val => onChange('inflationRate', val === '' ? 2.5 : Number(val))}
            placeholder="2.5"
          />
          <div className="flex items-center space-x-2 mt-2">
            <Switch
              id="adjustForInflation"
              checked={input.adjustForInflation ?? false}
              onCheckedChange={checked => onChange('adjustForInflation', checked)}
            />
            <Label htmlFor="adjustForInflation">
              {t('financialFreedom.calculator.fields.adjustForInflation')}
            </Label>
          </div>
        </div>
      </div>

      <CalculatorActions
        onCalculate={onCalculate}
        onReset={onReset}
        loadingLabel={isLoading ? t('financialFreedom.calculator.calculating') : undefined}
      />
    </div>
  );
}

/**
 * Freedom results display
 */
function FreedomResults({
  result,
  longevityResult,
  currency,
}: {
  result: FreedomCalculatorResult;
  longevityResult?: SavingsLongevityResult | null;
  currency: string;
}) {
  const { date: today } = useReportingCalendar();
  const { t, i18n } = useTranslation('tools');
  const yearsToFreedom = result.yearsToFreedom;

  const yearsText = t('financialFreedom.results.timeToFreedom_years', {
    count: result.yearsToFreedom,
  });
  const monthsText = t('financialFreedom.results.timeToFreedom_months', {
    count: result.monthsToFreedom,
  });
  const timeToFreedomDisplay =
    result.yearsToFreedom === 0
      ? monthsText
      : result.monthsToFreedom === 0
        ? yearsText
        : t('financialFreedom.results.timeToFreedom_combined', {
            defaultValue: '{{years}}, {{months}}',
            years: yearsText,
            months: monthsText,
          });

  return (
    <div className="mt-6 space-y-6">
      {/* Main Results Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <Card>
          <CardContent className="pt-6 h-full flex flex-col justify-center">
            <div className="text-center">
              <p className="text-sm text-muted-foreground mb-2">
                {t('financialFreedom.results.timeToFreedom')}
              </p>
              <p className="text-5xl font-bold text-primary">{timeToFreedomDisplay}</p>
              {result.isAchievable ? (
                <div className="flex items-center justify-center gap-2 mt-2 text-success">
                  <CheckCircle className="h-4 w-4" />
                  <span className="text-sm">{t('financialFreedom.results.achievable')}</span>
                </div>
              ) : (
                <div className="flex items-center justify-center gap-2 mt-2 text-warning">
                  <AlertCircle className="h-4 w-4" />
                  <span className="text-sm">{t('financialFreedom.results.notAchievable')}</span>
                </div>
              )}
            </div>
          </CardContent>
        </Card>

        {longevityResult && (
          <Card>
            <CardContent className="pt-6 h-full flex flex-col justify-center">
              <div className="text-center">
                <p className="text-sm text-muted-foreground mb-2">
                  {t('financialFreedom.results.savingsWillLast')}
                </p>
                {longevityResult.isInfinite ? (
                  <>
                    <p className="text-5xl font-bold text-success">
                      {t('financialFreedom.results.forever')}
                    </p>
                    <p className="text-sm text-muted-foreground mt-2">
                      {t('financialFreedom.results.returnsExceedExpenses')}
                    </p>
                  </>
                ) : longevityResult.exceedsProjection ? (
                  <>
                    <p className="text-5xl font-bold text-primary">
                      {t('financialFreedom.results.beyondProjection', {
                        years: longevityResult.yearsUntilDepletion,
                      })}
                    </p>
                    <p className="text-sm text-muted-foreground mt-2">
                      {t('financialFreedom.results.projectionFunded')}
                    </p>
                  </>
                ) : (
                  <>
                    <p className="text-5xl font-bold text-primary">
                      {longevityResult.yearsUntilDepletion > 0 &&
                        t('financialFreedom.results.timeToFreedom_years', {
                          count: longevityResult.yearsUntilDepletion,
                        })}
                      {longevityResult.yearsUntilDepletion > 0 && ' '}
                      {(longevityResult.totalMonthsUntilDepletion % 12 !== 0 ||
                        longevityResult.yearsUntilDepletion === 0) &&
                        t('financialFreedom.results.timeToFreedom_months', {
                          count: Math.ceil(longevityResult.totalMonthsUntilDepletion % 12),
                        })}
                    </p>
                    <p className="text-sm text-muted-foreground mt-2">
                      {t('financialFreedom.results.until', {
                        year: new Date(
                          today.getFullYear(),
                          today.getMonth() + Math.ceil(longevityResult.totalMonthsUntilDepletion),
                          1
                        ).toLocaleDateString(i18n.language, { month: 'long', year: 'numeric' }),
                      })}
                    </p>
                  </>
                )}
              </div>
            </CardContent>
          </Card>
        )}
      </div>

      <MonetaryChart>
        {/* Progress Chart */}
        {result.yearlyProjections.length > 0 && (
          <Card>
            <CardHeader>
              <CardTitle className="text-lg">
                {t('financialFreedom.results.pathToFreedom')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ProgressChart
                data={result.yearlyProjections}
                currentSavings={decimalValue(result, 'currentProgress') ?? result.currentProgress}
                targetAmount={
                  decimalValue(result, 'targetSavingsAmount') ?? result.targetSavingsAmount
                }
                currency={currency}
                yearsToFreedom={result.isAchievable ? yearsToFreedom : undefined}
              />
            </CardContent>
          </Card>
        )}
      </MonetaryChart>
      {/* Timeline Projection Table */}
      {result.yearlyProjections.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('financialFreedom.results.yearByYear')}</CardTitle>
          </CardHeader>
          <CardContent>
            <TimelineProjection
              projections={result.yearlyProjections}
              targetAmount={
                decimalValue(result, 'targetSavingsAmount') ?? result.targetSavingsAmount
              }
              currency={currency}
              yearsToFreedom={result.isAchievable ? yearsToFreedom : undefined}
            />
          </CardContent>
        </Card>
      )}

      {/* Sensitivity Analysis */}
      {result.sensitivityScenarios && result.sensitivityScenarios.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">{t('financialFreedom.results.whatIf')}</CardTitle>
          </CardHeader>
          <CardContent>
            <SensitivityAnalysis scenarios={result.sensitivityScenarios} />
          </CardContent>
        </Card>
      )}

      {/* Progress */}
      <Card>
        <CardHeader>
          <CardTitle className="text-lg">{t('financialFreedom.results.progressToGoal')}</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="space-y-4">
            <div className="flex justify-between text-sm">
              <span>
                <ConvertedAmount
                  amount={decimalValue(result, 'currentProgress') ?? result.currentProgress}
                  currency={currency}
                  inline
                />
              </span>
              <span>
                <ConvertedAmount
                  amount={decimalValue(result, 'targetSavingsAmount') ?? result.targetSavingsAmount}
                  currency={currency}
                  inline
                />
              </span>
            </div>
            <Progress value={result.progressPercentage} className="h-3" />
            <p className="text-center text-sm text-muted-foreground">
              {t('financialFreedom.results.percentOfGoal', {
                pct: formatDecimal(result.progressPercentage, 1),
              })}
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Key Metrics */}
      <div className="grid grid-cols-2 gap-4">
        <Card>
          <CardHeader>
            <CardTitle className="text-lg">
              {t('financialFreedom.results.targetAmount.title')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              <ConvertedAmount
                amount={decimalValue(result, 'targetSavingsAmount') ?? result.targetSavingsAmount}
                currency={currency}
                inline
              />
            </p>
            <p className="text-xs text-muted-foreground">
              <Trans
                t={t}
                i18nKey="financialFreedom.results.targetAmount.description"
                components={{
                  income: (
                    <ConvertedAmount
                      amount={
                        decimalValue(result, 'annualPassiveIncome') ?? result.annualPassiveIncome
                      }
                      currency={currency}
                      inline
                    />
                  ),
                }}
              />
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-lg">
              {t('financialFreedom.results.passiveIncome.title')}
            </CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-2xl font-bold">
              <ConvertedAmount
                amount={decimalValue(result, 'annualPassiveIncome') ?? result.annualPassiveIncome}
                currency={currency}
                inline
              />
              /yr
            </p>
            <p className="text-xs text-muted-foreground">
              {t('financialFreedom.results.passiveIncome.description', {
                rate: result.withdrawalRate ?? 4,
              })}
            </p>
          </CardContent>
        </Card>
      </div>

      {/* Message */}
      <Card>
        <CardContent className="pt-6">
          <p className="text-sm text-muted-foreground text-center">
            {result.isAchievable
              ? t('financialFreedom.results.achievableMessage', {
                  defaultValue: `Based on your inputs, you could achieve financial freedom in ${timeToFreedomDisplay}.`,
                  time: timeToFreedomDisplay,
                })
              : t('financialFreedom.results.notAchievableMessage', {
                  defaultValue:
                    'Financial freedom is not achievable within 50 years with current inputs.',
                })}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

export default FinancialFreedomCalculator;
