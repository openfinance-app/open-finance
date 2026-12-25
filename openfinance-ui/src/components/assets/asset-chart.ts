/** Leave room for the axis and dialog padding when a chart is open on a phone. */
export const assetChartTooltipStyle = {
  backgroundColor: 'var(--color-surface)',
  color: 'var(--color-text-primary)',
  border: '1px solid var(--color-border)',
  borderRadius: 8,
  padding: '6px 10px',
  fontSize: '0.875rem',
  maxWidth: 'min(14rem, 50vw)',
  whiteSpace: 'normal',
  overflowWrap: 'anywhere',
} as const;
