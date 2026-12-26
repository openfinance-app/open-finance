import { SimpleSelect } from '@/components/ui/SimpleSelect';
import { SearchableSelect } from '@/components/ui/SearchableSelect';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { decimalValue } from '@/utils/exact-decimal';
import { formatDecimal } from '@/utils/format';
import { useMemo, useState } from 'react';
import {
  BarChart,
  Bar,
  LineChart,
  Line,
  XAxis,
  YAxis,
  Tooltip,
  ResponsiveContainer,
  CartesianGrid,
  Cell,
} from 'recharts';
import { useTranslation } from 'react-i18next';
import { TrendingUp, TrendingDown } from 'lucide-react';
import { useYearlyBalance } from '@/hooks/useDashboard';
import { DEFAULT_CURRENCY } from '@/utils/currency';
import { divide, sum } from '@/utils/money';
import { useVisibility } from '@/context/VisibilityContext';
import { ConvertedAmount } from '@/components/ui/ConvertedAmount';
import { HelpTooltip } from '@/components/ui/HelpTooltip';
import { formatPercentage } from '@/utils/format';

type ViewMode = 'netWorth' | 'account' | 'institution';
type ChartType = 'bar' | 'line';

/** Encoded selection value: "netWorth" | "account:42" | "institution:7" */
type SelectionValue = string;

interface BalanceVariationCardProps {
  currency?: string;
}

const CustomTooltip = ({
  active,
  payload,
  currency,
}: {
  active?: boolean;
  payload?: { payload: { year: number; amount: number; variationPercentage: number | null } }[];
  currency: string;
}) => {
  if (active && payload && payload.length) {
    const data = payload[0].payload;
    return (
      <div className="bg-surface-elevated border border-border rounded-lg p-3 shadow-lg">
        <p className="text-text-primary font-semibold text-sm mb-1">{data.year}</p>
        <p className="text-primary font-mono text-sm">
          <ConvertedAmount
            amount={decimalValue(data, 'amount') ?? data.amount}
            currency={currency}
            inline
          />
        </p>
        {data.variationPercentage != null && (
          <p
            className={`text-xs mt-1 font-semibold ${
              data.variationPercentage >= 0 ? 'text-success' : 'text-error'
            }`}
          >
            {data.variationPercentage >= 0 ? '+' : ''}
            {formatPercentage(data.variationPercentage)}
          </p>
        )}
      </div>
    );
  }
  return null;
};

export default function BalanceVariationCard({
  currency = DEFAULT_CURRENCY,
}: BalanceVariationCardProps) {
  const { t } = useTranslation('dashboard');
  const { isAmountsVisible } = useVisibility();
  const { formatCompact } = useFormatCurrency();
  const { data: yearlyData, isLoading, error } = useYearlyBalance();

  const [selection, setSelection] = useState<SelectionValue>('netWorth');
  const [chartType, setChartType] = useState<ChartType>('bar');

  const effectiveCurrency = yearlyData?.currency ?? currency;

  // Parse selection value into viewMode + entityId
  const { viewMode, entityId } = useMemo((): { viewMode: ViewMode; entityId: number | null } => {
    if (selection === 'netWorth') return { viewMode: 'netWorth', entityId: null };
    if (selection.startsWith('account:'))
      return { viewMode: 'account', entityId: Number(selection.split(':')[1]) };
    if (selection.startsWith('institution:'))
      return { viewMode: 'institution', entityId: Number(selection.split(':')[1]) };
    return { viewMode: 'netWorth', entityId: null };
  }, [selection]);

  // Determine chart data based on selection
  const chartData = useMemo(() => {
    if (!yearlyData) return [];

    if (viewMode === 'netWorth') {
      return yearlyData.netWorth.map(dp => ({
        exactValues: dp.exactValues,
        year: dp.year,
        amount: dp.amount,
        variationPercentage: dp.variationPercentage,
      }));
    }

    const entries = viewMode === 'account' ? yearlyData.accounts : yearlyData.institutions;
    if (!entries || entries.length === 0) return [];

    const entry = entries.find(e => e.id === entityId);
    if (entry) {
      return entry.data.map(dp => ({
        exactValues: dp.exactValues,
        year: dp.year,
        amount: dp.amount,
        variationPercentage: dp.variationPercentage,
      }));
    }

    return [];
  }, [yearlyData, viewMode, entityId]);

  // Average yearly increase
  const averageIncrease = useMemo(() => {
    const variations = chartData
      .map((d: { variationPercentage: number | null }) => d.variationPercentage)
      .filter((v): v is number => v != null);
    if (variations.length === 0) return null;
    return divide(sum(variations), variations.length);
  }, [chartData]);

  if (isLoading) {
    return (
      <div className="bg-surface rounded-lg p-6 border border-border h-full animate-pulse">
        <div className="h-6 bg-surface-elevated rounded w-48 mb-4" />
        <div className="h-75 bg-surface-elevated rounded" />
      </div>
    );
  }

  if (error || !yearlyData || yearlyData.years.length === 0) {
    return (
      <div className="bg-surface rounded-lg p-6 border border-border h-full flex flex-col items-center justify-center text-text-secondary">
        <p className="text-sm">{t('balanceVariation.noData')}</p>
      </div>
    );
  }

  return (
    <div className="bg-surface rounded-lg p-6 border border-border h-full flex flex-col">
      {/* Header */}
      <div className="flex items-center justify-between mb-4 flex-wrap gap-2">
        <div className="flex items-center gap-1">
          <h3 className="plate-label ">{t('balanceVariation.title')}</h3>
          <HelpTooltip text={t('balanceVariation.tooltip')} side="right" />
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-center gap-3 mb-4">
        {/* Single grouped selector: Net Worth / Accounts / Institutions */}
        <SearchableSelect
          aria-label={t('variationScope')}
          value={selection}
          onValueChange={setSelection}
          className="max-w-64 bg-surface-elevated"
          options={[
            { value: 'netWorth', label: t('balanceVariation.viewNetWorth') },
            ...yearlyData.accounts.map(account => ({
              value: `account:${account.id}`,
              label: account.name,
              group: t('balanceVariation.viewAccounts'),
            })),
            ...yearlyData.institutions.map(institution => ({
              value: `institution:${institution.id}`,
              label: institution.name,
              group: t('balanceVariation.viewInstitutions'),
            })),
          ]}
        />

        {/* Chart type selector */}
        <SimpleSelect
          aria-label={t('variationChart')}
          value={chartType}
          onChange={event => setChartType(event.target.value as ChartType)}
          className="w-auto max-w-full bg-surface-elevated"
        >
          <option value="bar">{t('balanceVariation.chartBar')}</option>
          <option value="line">{t('balanceVariation.chartLine')}</option>
        </SimpleSelect>
      </div>

      {/* Average increase summary */}
      {averageIncrease != null && (
        <div className="mb-4 p-3 bg-surface-elevated rounded-lg flex flex-wrap items-center gap-x-2 gap-y-1">
          {averageIncrease >= 0 ? (
            <TrendingUp className="h-4 w-4 text-success" />
          ) : (
            <TrendingDown className="h-4 w-4 text-error" />
          )}
          <span className="text-sm text-text-secondary">
            {t('balanceVariation.averageIncrease')}:
          </span>
          <span
            className={`text-sm font-semibold ${
              averageIncrease >= 0 ? 'text-success' : 'text-error'
            }`}
          >
            {averageIncrease >= 0 ? '+' : ''}
            {formatPercentage(averageIncrease)} {t('balanceVariation.perYear')}
          </span>
        </div>
      )}

      {/* Chart */}
      <div className="flex-1 min-h-70" aria-hidden={!isAmountsVisible}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0} debounce={50}>
          {chartType === 'bar' ? (
            <BarChart
              accessibilityLayer={isAmountsVisible}
              data={chartData}
              margin={{ top: 5, right: 5, left: 5, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
              <XAxis
                dataKey="year"
                stroke="var(--color-text-secondary)"
                tick={{ fill: 'var(--color-text-secondary)', fontSize: 12 }}
                tickFormatter={(v: number) => String(v)}
              />
              <YAxis
                stroke="var(--color-text-secondary)"
                tick={{ fill: 'var(--color-text-secondary)', fontSize: 12 }}
                tickFormatter={(value: number) => {
                  if (!isAmountsVisible) return '••••';
                  return formatCompact(value, effectiveCurrency, { showSymbol: false });
                }}
              />
              {isAmountsVisible && (
                <Tooltip
                  content={<CustomTooltip currency={effectiveCurrency} />}
                  cursor={{ fill: 'var(--color-text-primary)', opacity: 0.08 }}
                />
              )}
              <Bar dataKey="amount" radius={[8, 8, 0, 0]} maxBarSize={60}>
                {chartData.map(
                  (
                    entry: { year: number; amount: number; variationPercentage: number | null },
                    _index: number
                  ) => (
                    <Cell
                      key={`cell-${entry.year}`}
                      fill={
                        entry.variationPercentage == null
                          ? '#6b7280'
                          : entry.variationPercentage >= 0
                            ? '#10b981'
                            : '#ef4444'
                      }
                    />
                  )
                )}
              </Bar>
            </BarChart>
          ) : (
            <LineChart
              accessibilityLayer={isAmountsVisible}
              data={chartData}
              margin={{ top: 5, right: 5, left: 5, bottom: 5 }}
            >
              <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
              <XAxis
                dataKey="year"
                stroke="var(--color-text-secondary)"
                tick={{ fill: 'var(--color-text-secondary)', fontSize: 12 }}
                tickFormatter={(v: number) => String(v)}
              />
              <YAxis
                stroke="var(--color-text-secondary)"
                tick={{ fill: 'var(--color-text-secondary)', fontSize: 12 }}
                tickFormatter={(value: number) => {
                  if (!isAmountsVisible) return '••••';
                  return formatCompact(value, effectiveCurrency, { showSymbol: false });
                }}
              />
              {isAmountsVisible && (
                <Tooltip
                  content={<CustomTooltip currency={effectiveCurrency} />}
                  cursor={{ stroke: '#374151', strokeDasharray: '3 3' }}
                />
              )}
              <Line
                type="monotone"
                dataKey="amount"
                stroke="#7b68ee"
                strokeWidth={2}
                dot={{ fill: '#7b68ee', r: 4 }}
                activeDot={{ r: 6, fill: '#7b68ee' }}
              />
            </LineChart>
          )}
        </ResponsiveContainer>
      </div>

      {/* Year-by-year breakdown below chart */}
      <div className="mt-4 grid grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-2 text-xs">
        {chartData.map(
          (d: { year: number; amount: number; variationPercentage: number | null }) => (
            <div key={d.year} className="bg-surface-elevated rounded-md p-2 text-center">
              <div className="text-text-secondary font-medium">{d.year}</div>
              <div className="text-text-primary font-mono font-semibold">
                <ConvertedAmount
                  amount={decimalValue(d, 'amount') ?? d.amount}
                  currency={effectiveCurrency}
                  inline
                />
              </div>
              {d.variationPercentage != null && (
                <div
                  className={`font-semibold ${
                    d.variationPercentage >= 0 ? 'text-success' : 'text-error'
                  }`}
                >
                  {d.variationPercentage >= 0 ? '+' : ''}
                  {formatDecimal(d.variationPercentage, 1)}%
                </div>
              )}
            </div>
          )
        )}
      </div>
    </div>
  );
}
