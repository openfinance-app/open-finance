import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { decimalValue, ExactDecimal } from '@/utils/exact-decimal';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router';
import type { ICashFlow } from '../../types/dashboard';
import type { DateRange } from '../ui/PeriodSelector';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { buildTransactionsLink } from '@/utils/navigation';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import PeriodLabel from '@/components/dashboard/PeriodLabel';
import { useVisibility } from '../../context/VisibilityContext';

interface CashFlowChartProps {
  cashFlow: ICashFlow;
  period?: number;
  periodLabel?: string;
  periodRange?: DateRange;
  currency?: string;
  navDateRange?: DateRange;
}

// Custom tooltip
const CustomTooltip = ({ active, payload, currency }: any) => {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="bg-surface-elevated border border-border rounded-lg p-3 shadow-lg">
        <p className="text-text-primary font-semibold text-sm mb-1">{data.name}</p>
        <p className="text-primary font-mono text-sm">
          <ConvertedAmount
            amount={decimalValue(data, 'amount') ?? data.amount}
            currency={currency}
            inline
          />
        </p>
      </div>
    );
  }
  return null;
};

/**
 * CashFlowChart - Bar chart showing income vs expenses
 *
 * Design:
 * - Green bars for income, red bars for expenses
 * - Dark theme with minimal grid lines
 * - Tooltip on hover with exact values
 */
export default function CashFlowChart({
  cashFlow,
  period = 30,
  periodLabel,
  periodRange,
  currency = DEFAULT_CURRENCY,
  navDateRange,
}: CashFlowChartProps) {
  const { t } = useTranslation('dashboard');
  const { isAmountsVisible } = useVisibility();
  const { formatCompact } = useFormatCurrency();
  const navigate = useNavigate();
  const navTo = (type: 'INCOME' | 'EXPENSE') =>
    navigate(buildTransactionsLink({ type, excludeTransfers: true, dateRange: navDateRange }));
  // Prepare data for the chart
  const data = [
    {
      name: t('cashFlowChart.income'),
      amount: cashFlow.income,
      exactValues: { amount: String(decimalValue(cashFlow, 'income') ?? 0) },
      fill: '#10b981', // green-500
    },
    {
      name: t('cashFlowChart.expenses'),
      amount: cashFlow.expenses,
      exactValues: { amount: String(decimalValue(cashFlow, 'expenses') ?? 0) },
      fill: '#ef4444', // red-500
    },
  ];

  return (
    <div className="bg-surface rounded-lg p-6 border border-border h-full flex flex-col">
      <div className="flex items-center justify-between mb-4 pr-6">
        <div className="flex items-center gap-1">
          <h3 className="plate-label ">{t('cashFlowChart.title')}</h3>
          <HelpTooltip text={t('cashFlowChart.tooltip')} side="right" />
        </div>
        <span className="text-xs text-text-secondary">
          <PeriodLabel range={periodRange}>
            {periodLabel ?? t('cashFlowChart.lastDays', { days: period })}
          </PeriodLabel>
        </span>
      </div>

      {/* Net Cash Flow Summary */}
      <div className="mb-6 p-4 bg-surface-elevated rounded-lg">
        <div className="text-xs text-text-secondary mb-1">{t('cashFlowChart.net')}</div>
        <div
          className={`text-2xl font-bold font-mono ${
            cashFlow.netCashFlow >= 0 ? 'text-success' : 'text-error'
          }`}
        >
          {cashFlow.netCashFlow >= 0 ? '+' : '-'}
          <ConvertedAmount
            amount={new ExactDecimal(decimalValue(cashFlow, 'netCashFlow') ?? 0).abs().toFixed()}
            currency={currency}
            inline
          />
        </div>
      </div>

      {/* Chart */}
      <div className="w-full h-[300px]" aria-hidden={!isAmountsVisible}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
          <BarChart
            accessibilityLayer={isAmountsVisible}
            data={data}
            margin={{ top: 5, right: 5, left: 5, bottom: 5 }}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
            <XAxis
              dataKey="name"
              stroke="var(--color-text-secondary)"
              tick={{ fill: 'var(--color-text-secondary)', fontSize: 12 }}
            />
            <YAxis
              stroke="var(--color-text-secondary)"
              tick={{ fill: 'var(--color-text-secondary)', fontSize: 12 }}
              tickFormatter={value => {
                if (!isAmountsVisible) {
                  return '••••';
                }
                return formatCompact(value, currency, { showSymbol: false });
              }}
            />
            {isAmountsVisible && (
              <Tooltip
                content={<CustomTooltip currency={currency} />}
                cursor={{ fill: 'var(--color-text-primary)', opacity: 0.08 }}
              />
            )}
            <Bar
              dataKey="amount"
              radius={[8, 8, 0, 0]}
              maxBarSize={100}
              cursor="pointer"
              onClick={(_, index) => navTo(index === 0 ? 'INCOME' : 'EXPENSE')}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* Income/Expense Breakdown */}
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))] gap-x-4 gap-y-1 text-sm">
        <button
          type="button"
          onClick={() => navTo('INCOME')}
          className="flex flex-wrap items-baseline justify-between gap-x-2 rounded px-2 py-1 hover:bg-surface-elevated transition-colors"
          aria-label={t('cashFlowChart.viewIncome')}
        >
          <span className="text-text-secondary">{t('cashFlowChart.income')}:</span>
          <span className="text-success font-semibold font-mono">
            <ConvertedAmount
              amount={decimalValue(cashFlow, 'income') ?? cashFlow.income}
              currency={currency}
              inline
            />
          </span>
        </button>
        <button
          type="button"
          onClick={() => navTo('EXPENSE')}
          className="flex flex-wrap items-baseline justify-between gap-x-2 rounded px-2 py-1 hover:bg-surface-elevated transition-colors"
          aria-label={t('cashFlowChart.viewExpenses')}
        >
          <span className="text-text-secondary">{t('cashFlowChart.expenses')}:</span>
          <span className="text-error font-semibold font-mono">
            <ConvertedAmount
              amount={decimalValue(cashFlow, 'expenses') ?? cashFlow.expenses}
              currency={currency}
              inline
            />
          </span>
        </button>
      </div>
    </div>
  );
}
