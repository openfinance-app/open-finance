import { decimalValue, exactSum } from '@/utils/exact-decimal';
import { useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { Calculator, RefreshCw, DollarSign, Percent, Calendar } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle } from '../ui/Card';
import { Label } from '../ui/Label';
import { NumberInput } from '@/components/ui/NumberInput';
import { Button } from '../ui/Button';
import { useLoanCalculator } from '../../hooks/useLoanCalculator';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { useAuthContext } from '@/context/AuthContext';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import {
  Tooltip as UITooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/Tooltip';
import {
  AreaChart,
  Area,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from 'recharts';

interface LoanCalculatorProps {
  className?: string;
}

export function LoanCalculator({ className }: LoanCalculatorProps) {
  const { t } = useTranslation('tools');
  const { baseCurrency } = useAuthContext();
  const { input, result, error, updateInput, resetInputs, calculate } = useLoanCalculator();
  const { format: formatCurrency } = useFormatCurrency();

  const handleCalculate = useCallback(() => {
    calculate();
  }, [calculate]);

  return (
    <div className={className}>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Calculator className="h-5 w-5" />
            {t('loanCalculator.title', 'Loan Calculator')}
          </CardTitle>
        </CardHeader>
        <CardContent>
          {error && (
            <p role="alert" className="text-sm text-error">
              {error}
            </p>
          )}
          <form
            className="mt-4 space-y-6"
            onSubmit={e => {
              e.preventDefault();
              handleCalculate();
            }}
          >
            {/* Input form */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {/* Principal */}
              <div className="space-y-1">
                <Label htmlFor="lc-principal">
                  {t('loanCalculator.fields.principal', 'Loan Amount')}
                </Label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <DollarSign className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <NumberInput
                    calculable
                    id="lc-principal"
                    min="0"
                    className="pl-10"
                    value={input.principal ? String(input.principal) : ''}
                    onChange={val => updateInput('principal', val || '0')}
                  />
                </div>
              </div>

              {/* Annual Rate */}
              <div className="space-y-1">
                <Label htmlFor="lc-rate">
                  {t('loanCalculator.fields.rate', 'Annual Interest Rate (%)')}
                </Label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <Percent className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <NumberInput
                    id="lc-rate"
                    min="0"
                    className="pl-10"
                    value={input.annualRate ? String(input.annualRate) : ''}
                    onChange={val => updateInput('annualRate', val ? Number(val) : 0)}
                  />
                </div>
              </div>

              {/* Years */}
              <div className="space-y-1">
                <Label htmlFor="lc-years">
                  {t('loanCalculator.fields.years', 'Loan Term (Years)')}
                </Label>
                <div className="relative">
                  <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none">
                    <Calendar className="h-4 w-4 text-muted-foreground" />
                  </div>
                  <NumberInput
                    id="lc-years"
                    min={1}
                    className="pl-10"
                    value={input.years ? String(input.years) : ''}
                    onChange={val => updateInput('years', Number(val))}
                  />
                </div>
              </div>
            </div>

            {/* Actions */}
            <div className="flex flex-wrap items-center gap-4 pt-4 border-t">
              <Button type="submit" className="flex-1 md:flex-none">
                <Calculator className="w-4 h-4 mr-2" />
                {t('common.calculate', 'Calculate')}
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={resetInputs}
                className="flex-1 md:flex-none"
              >
                <RefreshCw className="w-4 h-4 mr-2" />
                {t('common.reset', 'Reset')}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>

      {/* Results */}
      {result && (
        <div className="mt-8 space-y-8 animate-in fade-in slide-in-from-bottom-4 duration-500">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            <Card className="bg-primary/5 border-primary/20">
              <CardContent className="pt-6">
                <div className="text-sm font-medium text-muted-foreground mb-1">
                  {t('loanCalculator.results.monthlyPayment', 'Monthly Payment')}
                </div>
                <TooltipProvider delayDuration={150}>
                  <UITooltip>
                    <TooltipTrigger asChild>
                      <div className="text-3xl font-bold text-foreground truncate">
                        <ConvertedAmount
                          amount={decimalValue(result, 'monthlyPayment') ?? result.monthlyPayment}
                          currency={baseCurrency}
                          inline
                        />
                      </div>
                    </TooltipTrigger>
                    <TooltipContent
                      className="bg-surface-elevated text-xs whitespace-nowrap border-border shadow-md"
                      sideOffset={4}
                    >
                      <ConvertedAmount
                        amount={decimalValue(result, 'monthlyPayment') ?? result.monthlyPayment}
                        currency={baseCurrency}
                        inline
                      />
                    </TooltipContent>
                  </UITooltip>
                </TooltipProvider>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-6">
                <div className="text-sm font-medium text-muted-foreground mb-1">
                  {t('loanCalculator.results.totalInterest', 'Total Interest')}
                </div>
                <TooltipProvider delayDuration={150}>
                  <UITooltip>
                    <TooltipTrigger asChild>
                      <div className="text-2xl font-semibold text-foreground truncate">
                        <ConvertedAmount
                          amount={decimalValue(result, 'totalInterest') ?? result.totalInterest}
                          currency={baseCurrency}
                          inline
                        />
                      </div>
                    </TooltipTrigger>
                    <TooltipContent
                      className="bg-surface-elevated text-xs whitespace-nowrap border-border shadow-md"
                      sideOffset={4}
                    >
                      <ConvertedAmount
                        amount={decimalValue(result, 'totalInterest') ?? result.totalInterest}
                        currency={baseCurrency}
                        inline
                      />
                    </TooltipContent>
                  </UITooltip>
                </TooltipProvider>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="pt-6">
                <div className="text-sm font-medium text-muted-foreground mb-1">
                  {t('loanCalculator.results.totalPayment', 'Total Payment')}
                </div>
                <TooltipProvider delayDuration={150}>
                  <UITooltip>
                    <TooltipTrigger asChild>
                      <div className="text-2xl font-semibold text-foreground truncate">
                        <ConvertedAmount
                          amount={decimalValue(result, 'totalPayment') ?? result.totalPayment}
                          currency={baseCurrency}
                          inline
                        />
                      </div>
                    </TooltipTrigger>
                    <TooltipContent
                      className="bg-surface-elevated text-xs whitespace-nowrap border-border shadow-md"
                      sideOffset={4}
                    >
                      <ConvertedAmount
                        amount={decimalValue(result, 'totalPayment') ?? result.totalPayment}
                        currency={baseCurrency}
                        inline
                      />
                    </TooltipContent>
                  </UITooltip>
                </TooltipProvider>
              </CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader>
              <CardTitle>{t('loanCalculator.results.chartTitle', 'Balance Over Time')}</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="h-[400px] w-full mt-4">
                <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                  <AreaChart
                    data={result.amortizationSchedule.filter(
                      (_, i) => i % 12 === 0 || i === result.amortizationSchedule.length - 1
                    )}
                    margin={{ top: 10, right: 30, left: 0, bottom: 0 }}
                  >
                    <defs>
                      <linearGradient id="colorBalance" x1="0" y1="0" x2="0" y2="1">
                        <stop offset="5%" stopColor="#3b82f6" stopOpacity={0.3} />
                        <stop offset="95%" stopColor="#3b82f6" stopOpacity={0} />
                      </linearGradient>
                    </defs>
                    <XAxis
                      dataKey="paymentNumber"
                      tickFormatter={val => `Year ${Math.round(val / 12)}`}
                      stroke="#888888"
                      fontSize={12}
                    />
                    <YAxis
                      tickFormatter={val =>
                        formatCurrency(val, baseCurrency, { compact: true, showSymbol: false })
                      }
                      stroke="#888888"
                      fontSize={12}
                    />
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#E5E7EB" />
                    <Tooltip
                      formatter={(value, _name, item) => [
                        formatCurrency(
                          decimalValue(item.payload, 'remainingBalance') ?? (value as number),
                          baseCurrency
                        ),
                        'Balance',
                      ]}
                      labelFormatter={label =>
                        `Payment ${label} (Year ${(Number(label) / 12).toFixed(1)})`
                      }
                    />
                    <Area
                      type="monotone"
                      dataKey="remainingBalance"
                      stroke="#3b82f6"
                      strokeWidth={2}
                      fillOpacity={1}
                      fill="url(#colorBalance)"
                      name="Remaining Balance"
                    />
                  </AreaChart>
                </ResponsiveContainer>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                {t('loanCalculator.results.schedule', 'Amortization Schedule (Yearly)')}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full text-sm text-left">
                  <thead className="bg-muted text-muted-foreground">
                    <tr>
                      <th className="px-4 py-3 font-medium rounded-tl-lg">
                        {t('loanCalculator.results.table.year', 'Year')}
                      </th>
                      <th className="px-4 py-3 font-medium text-right">
                        {t('loanCalculator.results.table.payment', 'Total Payment')}
                      </th>
                      <th className="px-4 py-3 font-medium text-right">
                        {t('loanCalculator.results.table.principal', 'Principal Paid')}
                      </th>
                      <th className="px-4 py-3 font-medium text-right">
                        {t('loanCalculator.results.table.interest', 'Interest Paid')}
                      </th>
                      <th className="px-4 py-3 font-medium text-right rounded-tr-lg">
                        {t('loanCalculator.results.table.balance', 'Remaining Balance')}
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {(() => {
                      const yearlyStats: {
                        year: number;
                        payment: number | string;
                        principal: number | string;
                        interest: number | string;
                        balance: number | string;
                      }[] = [];
                      let yearPrincipal = '0';
                      let yearInterest = '0';
                      let yearPayment = '0';

                      result.amortizationSchedule.forEach(entry => {
                        yearPrincipal = exactSum([
                          yearPrincipal,
                          decimalValue(entry, 'principalPortion') ?? 0,
                        ]);
                        yearInterest = exactSum([
                          yearInterest,
                          decimalValue(entry, 'interestPortion') ?? 0,
                        ]);
                        yearPayment = exactSum([
                          yearPayment,
                          decimalValue(entry, 'paymentAmount') ?? 0,
                        ]);

                        if (
                          entry.paymentNumber % 12 === 0 ||
                          entry.paymentNumber === result.amortizationSchedule.length
                        ) {
                          yearlyStats.push({
                            year: Math.ceil(entry.paymentNumber / 12),
                            payment: yearPayment,
                            principal: yearPrincipal,
                            interest: yearInterest,
                            balance: decimalValue(entry, 'remainingBalance') ?? 0,
                          });
                          yearPrincipal = '0';
                          yearInterest = '0';
                          yearPayment = '0';
                        }
                      });

                      return yearlyStats.map(stat => (
                        <tr key={stat.year} className="hover:bg-muted/50 transition-colors">
                          <td className="px-4 py-3 font-medium text-foreground">{stat.year}</td>
                          <td className="px-4 py-3 text-right">
                            <ConvertedAmount
                              amount={decimalValue(stat, 'payment') ?? stat.payment}
                              currency={baseCurrency}
                              inline
                            />
                          </td>
                          <td className="px-4 py-3 text-right text-muted-foreground">
                            <ConvertedAmount
                              amount={decimalValue(stat, 'principal') ?? stat.principal}
                              currency={baseCurrency}
                              inline
                            />
                          </td>
                          <td className="px-4 py-3 text-right text-red-600 dark:text-red-400">
                            <ConvertedAmount
                              amount={decimalValue(stat, 'interest') ?? stat.interest}
                              currency={baseCurrency}
                              inline
                            />
                          </td>
                          <td className="px-4 py-3 text-right font-medium text-foreground">
                            <ConvertedAmount
                              amount={decimalValue(stat, 'balance') ?? stat.balance}
                              currency={baseCurrency}
                              inline
                            />
                          </td>
                        </tr>
                      ));
                    })()}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
