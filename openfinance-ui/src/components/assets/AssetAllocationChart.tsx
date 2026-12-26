/**
 * AssetAllocationChart Component
 * Task 5.4.2: Create AssetAllocationChart component
 *
 * Pie chart showing asset allocation by type with percentages
 */
import { ChartPie } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useVisibility } from '@/context/VisibilityContext';
import { PieChart, Pie, Cell, ResponsiveContainer, Legend, Tooltip } from 'recharts';
import type { AssetAllocation } from '@/utils/portfolio';
import { formatPercentage } from '@/utils/portfolio';
import { useFormatCurrency } from '@/hooks/useFormatCurrency';
import { ASSET_TYPE_COLORS, ASSET_TYPE_COLOR_FALLBACKS } from '@/constants/colors';

interface AssetAllocationChartProps {
  data: AssetAllocation[];
}

/**
 * Get color for asset type
 */
const getColor = (type: string, index: number): string => {
  return (
    ASSET_TYPE_COLORS[type] || ASSET_TYPE_COLOR_FALLBACKS[index % ASSET_TYPE_COLOR_FALLBACKS.length]
  );
};

/**
 * Custom tooltip for the pie chart
 */
interface CustomTooltipProps {
  active?: boolean;
  payload?: Array<{
    name: string;
    value: number;
    payload: AssetAllocation;
  }>;
  formatFn: (amount: number, currency?: string | null) => string;
}

function CustomTooltip({ active, payload, formatFn }: CustomTooltipProps) {
  const { t } = useTranslation('assets');
  if (active && payload && payload.length > 0) {
    const data = payload[0].payload;
    return (
      <div className="bg-surface border border-border rounded-lg p-3 shadow-lg">
        <p className="text-sm font-medium text-foreground mb-1">
          {t(`types.${data.type}`, { defaultValue: data.type })}
        </p>
        <p className="text-sm text-muted-foreground">
          {t('allocationValue', { value: formatFn(data.value) })}
        </p>
        <p className="text-sm text-muted-foreground">
          {t('allocationShare', { value: formatPercentage(data.percentage, false) })}
        </p>
        <p className="text-sm text-muted-foreground">
          {t('allocationAssets', { value: data.count })}
        </p>
      </div>
    );
  }
  return null;
}

/**
 * Custom label for pie chart slices
 */

function renderCustomLabel({ cx, cy, midAngle, innerRadius, outerRadius, percent }: any) {
  // Only show label if percentage is >= 5%
  if (percent < 0.05) return null;

  const RADIAN = Math.PI / 180;
  const radius = innerRadius + (outerRadius - innerRadius) * 0.5;
  const x = cx + radius * Math.cos(-midAngle * RADIAN);
  const y = cy + radius * Math.sin(-midAngle * RADIAN);

  return (
    <text
      x={x}
      y={y}
      fill="white"
      textAnchor={x > cx ? 'start' : 'end'}
      dominantBaseline="central"
      className="text-xs font-medium"
    >
      {`${(percent * 100).toFixed(0)}%`}
    </text>
  );
}

/**
 * Custom legend renderer
 */
interface LegendProps {
  payload?: Array<{
    value: string;
    type: string;
    color: string;
    payload: AssetAllocation;
  }>;
}

function CustomLegend({ payload }: LegendProps) {
  const { t } = useTranslation('assets');
  if (!payload) return null;

  return (
    <div className="flex flex-wrap justify-center gap-3 mt-4">
      {payload.map((entry, index) => (
        <div key={`legend-${index}`} className="flex items-center gap-2">
          <div className="w-3 h-3 rounded-full" style={{ backgroundColor: entry.color }} />
          <span className="text-xs text-muted-foreground">
            {t(`types.${entry.payload.type}`, { defaultValue: entry.payload.type })}
          </span>
        </div>
      ))}
    </div>
  );
}

export function AssetAllocationChart({ data }: AssetAllocationChartProps) {
  const { format } = useFormatCurrency();
  const { t } = useTranslation('assets');
  const { isAmountsVisible } = useVisibility();
  // Empty state
  if (!data || data.length === 0) {
    return (
      <div className="flex items-center justify-center h-[300px] text-muted-foreground">
        <div className="text-center">
          <ChartPie
            aria-hidden="true"
            className="h-12 w-12 mx-auto mb-2 text-muted-foreground/30"
          />
          <p className="text-sm">{t('noAllocation')}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="w-full h-[400px]" aria-hidden={!isAmountsVisible}>
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <PieChart accessibilityLayer={isAmountsVisible}>
          <Pie
            data={data}
            cx="50%"
            cy="50%"
            labelLine={false}
            label={renderCustomLabel}
            outerRadius={120}
            innerRadius={60}
            fill="#8884d8"
            dataKey="value"
            animationBegin={0}
            animationDuration={800}
          >
            {data.map((entry, index) => (
              <Cell
                key={`cell-${index}`}
                fill={getColor(entry.type, index)}
                className="stroke-background hover:opacity-80 transition-opacity cursor-pointer"
                strokeWidth={2}
              />
            ))}
          </Pie>
          {isAmountsVisible && <Tooltip content={<CustomTooltip formatFn={format} />} />}
          <Legend content={<CustomLegend />} />
        </PieChart>
      </ResponsiveContainer>
    </div>
  );
}
