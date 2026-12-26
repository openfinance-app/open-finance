import { MonetaryChart } from '@/components/ui/MonetaryChart';
import { decimalValue, decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import { AlertCircle, TrendingUp, PiggyBank, Percent, DollarSign } from 'lucide-react';
import { CalculatorActions } from '@/components/ui/CalculatorActions';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/Card';
import { NumberInput } from '@/components/ui/NumberInput';
import { Label } from '@/components/ui/Label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/Select';
import { Switch } from '@/components/ui/Switch';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { useCompoundInterest } from '@/hooks/useCompoundInterest';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useAuthContext } from '@/context/AuthContext';
import type {
  CompoundingFrequency,
  CompoundInterestResult,
  CompoundInterestYearlyBreakdown,
} from '../../types/calculator';

// ---------------------------------------------------------------------------
// Compounding frequency options
// ---------------------------------------------------------------------------
const FREQUENCY_OPTIONS: { value: CompoundingFrequency; labelKey: string }[] = [
  { value: 1, labelKey: 'annually' },
  { value: 2, labelKey: 'semiAnnually' },
  { value: 4, labelKey: 'quarterly' },
  { value: 12, labelKey: 'monthly' },
  { value: 52, labelKey: 'weekly' },
  { value: 365, labelKey: 'daily' },
];

// ---------------------------------------------------------------------------
// Main Component
// ---------------------------------------------------------------------------
interface CompoundInterestCalculatorProps {
  className?: string;
}

export function CompoundInterestCalculator({ className }: CompoundInterestCalculatorProps) {
  const { t } = useTranslation('tools');
  const { baseCurrency } = useAuthContext();
  const { input, result, isLoading, error, updateInput, resetInputs, calculate } =
    useCompoundInterest(baseCurrency);
  const { format: formatCurrency } = useFormatCurrency();

  const handleCalculate = useCallback(() => {
    calculate();
  }, [calculate]);

  return (
    <div className={className}>
      <Card className="p-4 sm:p-6">
        <CardContent>
          <div className="space-y-6">
            {/* ---- Error ---- */}
            {error && (
              <div
                role="alert"
                className="flex items-center gap-2 p-3 text-sm text-error bg-error/10 rounded-md"
              >
                <AlertCircle className="h-4 w-4 shrink-0" />
                {error}
              </div>
            )}

            {/* ---- Input form ---- */}
            <form
              aria-label={t('compoundInterest.calculator.title')}
              onSubmit={e => {
                e.preventDefault();
                handleCalculate();
              }}
              className="space-y-6"
            >
              <div className="grid grid-cols-1 md:grid-cols-2 gap-x-6 gap-y-4">
                {/* Principal */}
                <div className="space-y-1">
                  <Label
                    help={t('compoundInterest.calculator.fields.principal.description')}
                    descriptionId="ci-principal-help"
                    htmlFor="ci-principal"
                  >
                    {t('compoundInterest.calculator.fields.principal.label')}
                  </Label>
                  <NumberInput
                    calculable
                    id="ci-principal"
                    aria-describedby="ci-principal-help"
                    min={0}
                    value={String(input.principal)}
                    onChange={val => updateInput('principal', val || '0')}
                  />
                </div>

                {/* Annual rate */}
                <div className="space-y-1">
                  <Label htmlFor="ci-rate" className="flex min-h-6 items-center">
                    {t('compoundInterest.calculator.fields.annualRate.label')}
                  </Label>
                  <NumberInput
                    id="ci-rate"
                    aria-describedby="ci-rate-help"
                    min={0}
                    max={100}
                    value={String(input.annualRate)}
                    onChange={val => updateInput('annualRate', Number(val))}
                  />
                  <p className="text-xs text-text-secondary" id="ci-rate-help">
                    {t('compoundInterest.calculator.fields.annualRate.description')}
                  </p>
                </div>

                {/* Compounding frequency */}
                <div className="space-y-1">
                  <Label
                    help={t('compoundInterest.calculator.fields.frequency.description')}
                    descriptionId="ci-frequency-help"
                    htmlFor="ci-frequency"
                  >
                    {t('compoundInterest.calculator.fields.frequency.label')}
                  </Label>
                  <Select
                    value={String(input.compoundingFrequency)}
                    onValueChange={v =>
                      updateInput('compoundingFrequency', Number(v) as CompoundingFrequency)
                    }
                  >
                    <SelectTrigger id="ci-frequency" aria-describedby="ci-frequency-help">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {FREQUENCY_OPTIONS.map(opt => (
                        <SelectItem key={opt.value} value={String(opt.value)}>
                          {t(
                            `compoundInterest.calculator.fields.frequency.options.${opt.labelKey}`
                          )}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>

                {/* Duration */}
                <div className="space-y-1">
                  <Label htmlFor="ci-years" className="flex min-h-6 items-center">
                    {t('compoundInterest.calculator.fields.years.label')}
                  </Label>
                  <NumberInput
                    id="ci-years"
                    aria-describedby="ci-years-help"
                    min={1}
                    max={100}
                    value={String(input.years)}
                    onChange={val => updateInput('years', Number(val))}
                  />
                  <p className="text-xs text-text-secondary" id="ci-years-help">
                    {t('compoundInterest.calculator.fields.years.description')}
                  </p>
                </div>

                {/* Regular contribution */}
                <div className="space-y-1">
                  <Label htmlFor="ci-contribution" className="flex min-h-6 items-center">
                    {t('compoundInterest.calculator.fields.contribution.label')}
                  </Label>
                  <NumberInput
                    calculable
                    id="ci-contribution"
                    aria-describedby="ci-contribution-help"
                    min={0}
                    value={String(input.regularContribution)}
                    onChange={val => updateInput('regularContribution', val || '0')}
                  />
                  <p className="text-xs text-text-secondary" id="ci-contribution-help">
                    {t('compoundInterest.calculator.fields.contribution.description')}
                  </p>
                </div>

                {/* Contribution timing */}
                <div className="flex flex-col justify-center md:pt-7">
                  <div className="flex flex-wrap items-center gap-3 [&>span]:flex-[1_1_10rem]">
                    <Switch
                      id="ci-timing"
                      aria-describedby="ci-timing-help"
                      checked={input.contributionAtBeginning}
                      onCheckedChange={v => updateInput('contributionAtBeginning', v)}
                    />
                    <Label
                      help={t('compoundInterest.calculator.fields.contributionTimingDescription')}
                      descriptionId="ci-timing-help"
                      htmlFor="ci-timing"
                      className="cursor-pointer"
                    >
                      {t('compoundInterest.calculator.fields.contributionTiming')}
                    </Label>
                  </div>
                </div>
              </div>

              <CalculatorActions
                onReset={resetInputs}
                loadingLabel={isLoading ? t('compoundInterest.calculator.calculating') : undefined}
              />
            </form>

            {/* ---- Results ---- */}
            {result && (
              <ResultsSection
                result={result}
                currency={baseCurrency}
                formatCurrency={val => formatCurrency(val, baseCurrency)}
                t={t}
              />
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Results section
// ---------------------------------------------------------------------------
interface ResultsSectionProps {
  result: CompoundInterestResult;
  currency: string;
  formatCurrency: (val: number | string) => string;
  t: (key: string) => string;
}

function ResultsSection({ result, currency, formatCurrency, t }: ResultsSectionProps) {
  return (
    <div className="space-y-6">
      {/* Summary cards */}
      <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] md:grid-cols-4 gap-4">
        <SummaryCard
          icon={<TrendingUp className="h-4 w-4 text-success" />}
          label={t('compoundInterest.results.finalBalance')}
          value={
            <ConvertedAmount
              amount={decimalValue(result, 'finalBalance') ?? result.finalBalance}
              currency={currency}
              inline
            />
          }
          highlight
        />
        <SummaryCard
          icon={<DollarSign className="h-4 w-4 text-info" />}
          label={t('compoundInterest.results.totalInterest')}
          value={
            <ConvertedAmount
              amount={decimalValue(result, 'totalInterest') ?? result.totalInterest}
              currency={currency}
              inline
            />
          }
        />
        <SummaryCard
          icon={<PiggyBank className="h-4 w-4 text-warning" />}
          label={t('compoundInterest.results.totalInvested')}
          value={
            <ConvertedAmount
              amount={decimalValue(result, 'totalInvested') ?? result.totalInvested}
              currency={currency}
              inline
            />
          }
        />
        <SummaryCard
          icon={<Percent className="h-4 w-4 text-purple-500" />}
          label={t('compoundInterest.results.effectiveAnnualRate')}
          value={`${formatDecimal(result.effectiveAnnualRate, 2)}%`}
        />
      </div>

      <MonetaryChart>
        {/* Chart */}
        <GrowthChart breakdown={result.yearlyBreakdown} formatCurrency={formatCurrency} t={t} />
      </MonetaryChart>
      {/* Breakdown table */}
      <BreakdownTable breakdown={result.yearlyBreakdown} currency={currency} t={t} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Summary card
// ---------------------------------------------------------------------------
function SummaryCard({
  icon,
  label,
  value,
  highlight = false,
}: {
  icon: React.ReactNode;
  label: string;
  value: React.ReactNode;
  highlight?: boolean;
}) {
  return (
    <Card className={highlight ? 'border-success/30 bg-success/10' : undefined}>
      <CardContent className="pt-4">
        <div className="flex items-center gap-2 mb-1">
          {icon}
          <p className="text-xs text-text-muted font-medium">{label}</p>
        </div>
        <p
          className={`number-display text-lg font-bold [overflow-wrap:anywhere] ${highlight ? 'text-success' : 'text-text-primary'}`}
        >
          {value}
        </p>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Growth chart (stacked area: principal / contributions / interest)
// ---------------------------------------------------------------------------
function GrowthChart({
  breakdown,
  formatCurrency,
  t,
}: {
  breakdown: CompoundInterestYearlyBreakdown[];
  formatCurrency: (val: number | string) => string;
  t: (key: string) => string;
}) {
  // Build chart data suitable for a stacked area
  const chartData = breakdown.map(row => {
    const initPrincipal = decimalField(breakdown[0], 'startingBalance');
    const totalContribs = new ExactDecimal(decimalField(row, 'cumulativePrincipal'))
      .minus(initPrincipal)
      .toFixed();
    return {
      year: `Y${row.year}`,
      [t('compoundInterest.chart.principal')]: Number(initPrincipal),
      [t('compoundInterest.chart.contributions')]: Number(totalContribs),
      [t('compoundInterest.chart.interest')]: row.cumulativeInterest,
      exactValues: {
        [t('compoundInterest.chart.principal')]: initPrincipal,
        [t('compoundInterest.chart.contributions')]: totalContribs,
        [t('compoundInterest.chart.interest')]: decimalField(row, 'cumulativeInterest'),
      },
    };
  });

  const principalKey = t('compoundInterest.chart.principal');
  const contributionsKey = t('compoundInterest.chart.contributions');
  const interestKey = t('compoundInterest.chart.interest');

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('compoundInterest.results.growthChart')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ResponsiveContainer width="100%" height={300} minWidth={0}>
          <AreaChart data={chartData} margin={{ top: 4, right: 16, left: 0, bottom: 0 }}>
            <defs>
              <linearGradient id="colorPrincipal" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.8} />
                <stop offset="95%" stopColor="#3b82f6" stopOpacity={0.2} />
              </linearGradient>
              <linearGradient id="colorContributions" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#f59e0b" stopOpacity={0.8} />
                <stop offset="95%" stopColor="#f59e0b" stopOpacity={0.2} />
              </linearGradient>
              <linearGradient id="colorInterest" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#22c55e" stopOpacity={0.8} />
                <stop offset="95%" stopColor="#22c55e" stopOpacity={0.2} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="year" tick={{ fontSize: 11 }} />
            <YAxis
              tickFormatter={(v: number) => formatCurrency(v)}
              tick={{ fontSize: 11 }}
              width={90}
            />
            <Tooltip
              formatter={(value: number | undefined, name, item) =>
                value != null
                  ? formatCurrency(
                      item.payload?.exactValues?.[String(item.dataKey ?? name)] ?? value
                    )
                  : ''
              }
            />
            <Legend />
            <Area
              type="monotone"
              dataKey={principalKey}
              stackId="1"
              stroke="#3b82f6"
              fill="url(#colorPrincipal)"
            />
            <Area
              type="monotone"
              dataKey={contributionsKey}
              stackId="1"
              stroke="#f59e0b"
              fill="url(#colorContributions)"
            />
            <Area
              type="monotone"
              dataKey={interestKey}
              stackId="1"
              stroke="#22c55e"
              fill="url(#colorInterest)"
            />
          </AreaChart>
        </ResponsiveContainer>
      </CardContent>
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Year-by-year breakdown table
// ---------------------------------------------------------------------------
function BreakdownTable({
  breakdown,
  currency,
  t,
}: {
  breakdown: CompoundInterestYearlyBreakdown[];
  currency: string;
  t: (key: string) => string;
}) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('compoundInterest.results.yearlyBreakdown')}</CardTitle>
      </CardHeader>
      <CardContent>
        <div className="overflow-x-auto">
          <table className="finance-table w-full text-sm">
            <thead>
              <tr className="border-b text-text-muted text-left">
                <th scope="col" className="pr-4 text-left">
                  {t('compoundInterest.results.table.year')}
                </th>
                <th scope="col" className="pr-4 numeric-cell">
                  {t('compoundInterest.results.table.startBalance')}
                </th>
                <th scope="col" className="pr-4 numeric-cell">
                  {t('compoundInterest.results.table.contributions')}
                </th>
                <th scope="col" className="pr-4 numeric-cell">
                  {t('compoundInterest.results.table.interest')}
                </th>
                <th scope="col" className="pr-4 numeric-cell">
                  {t('compoundInterest.results.table.endBalance')}
                </th>
                <th scope="col" className="numeric-cell">
                  {t('compoundInterest.results.table.totalInterest')}
                </th>
              </tr>
            </thead>
            <tbody>
              {breakdown.map(row => (
                <tr key={row.year} className="border-b border-border/50 hover:bg-surface/50">
                  <td className="py-2 pr-4 font-medium">{row.year}</td>
                  <td className="py-2 numeric-cell pr-4">
                    <ConvertedAmount
                      amount={decimalValue(row, 'startingBalance') ?? row.startingBalance}
                      currency={currency}
                      inline
                    />
                  </td>
                  <td className="py-2 numeric-cell pr-4">
                    <ConvertedAmount
                      amount={decimalValue(row, 'contributions') ?? row.contributions}
                      currency={currency}
                      inline
                    />
                  </td>
                  <td className="py-2 numeric-cell pr-4 text-success">
                    <ConvertedAmount
                      amount={decimalValue(row, 'interestEarned') ?? row.interestEarned}
                      currency={currency}
                      inline
                    />
                  </td>
                  <td className="py-2 pr-4 numeric-cell font-medium">
                    <ConvertedAmount
                      amount={decimalValue(row, 'endingBalance') ?? row.endingBalance}
                      currency={currency}
                      inline
                    />
                  </td>
                  <td className="py-2 numeric-cell text-success">
                    <ConvertedAmount
                      amount={decimalValue(row, 'cumulativeInterest') ?? row.cumulativeInterest}
                      currency={currency}
                      inline
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </CardContent>
    </Card>
  );
}
