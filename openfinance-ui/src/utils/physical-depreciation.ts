import type Decimal from 'decimal.js';
import type {
  AssetCondition,
  AssetType,
  AssetValuation,
  AssetValuationHistory,
} from '@/types/asset';
import { decimalField, ExactDecimal } from '@/utils/exact-decimal';
import { isValidDecimalString } from '@/utils/money';

interface EstimateInput {
  type: AssetType;
  acquisitionType?: 'PURCHASE' | 'PLANNED' | 'GIFT';
  purchaseDate: string;
  purchasePrice: string;
  quantity: string;
  receivedValue?: string | null;
  condition?: AssetCondition | null;
}

interface Period {
  start: string;
  history: AssetValuationHistory;
  /** Exclude the replaced row, even when moving it forward. */
  entry?: AssetValuation;
  acquisitionChanged?: boolean;
}

const halfValueYears: Partial<Record<AssetType, string>> = {
  VEHICLE: '5',
  ELECTRONICS: '1.5',
  FURNITURE: '4',
};
const conditionFactor: Record<AssetCondition, string> = {
  NEW: '1.10',
  EXCELLENT: '1.05',
  GOOD: '1',
  FAIR: '0.90',
  POOR: '0.80',
};

export function holdsValue(type: AssetType): boolean {
  return type === 'JEWELRY' || type === 'COLLECTIBLE';
}

export function referenceValuation(
  purchaseDate: string,
  period: Period
): AssetValuation | undefined {
  const { entry, history, start } = period;
  if (entry?.valuationMode === 'AUTOMATIC' && entry.depreciationRate != null) return;
  return history.entries.find(
    row =>
      row.valuationMode === 'MANUAL' &&
      row.effectiveDate >= purchaseDate &&
      row.effectiveDate < start &&
      row.effectiveDate !== entry?.effectiveDate
  );
}

// Like LocalDate.plusYears, use February 28 in a non-leap anniversary year.
function anniversary(acquired: Date, year: number): number {
  const result = new Date(acquired);
  result.setUTCFullYear(year);
  if (result.getUTCMonth() !== acquired.getUTCMonth()) result.setUTCDate(0);
  return result.getTime();
}

function elapsed(acquired: Date, asOf: Date) {
  let year = asOf.getUTCFullYear();
  if (anniversary(acquired, year) > asOf.getTime()) year--;
  const start = anniversary(acquired, year);
  return {
    years: year - acquired.getUTCFullYear(),
    duration: anniversary(acquired, year + 1) - start,
    elapsed: asOf.getTime() - start,
  };
}

function age(acquired: Date, day: Date): Decimal {
  const period = elapsed(acquired, day);
  return new ExactDecimal(period.elapsed).dividedBy(period.duration).plus(period.years);
}

/** Only an existing saved schedule can use the former declining-balance calculation. */
function savedEstimate(
  entry: AssetValuation,
  basis: Decimal,
  factor: string,
  acquired: Date,
  date: Date
): Decimal {
  const { years, elapsed: days, duration } = elapsed(acquired, date);
  const remaining = new ExactDecimal(1).minus(
    new ExactDecimal(decimalField(entry, 'depreciationRate')).dividedBy(100)
  );
  const balance = basis.times(remaining.pow(years));
  const opening = years === 0 ? basis : balance.times(factor);
  const closing = balance.times(remaining).times(factor);
  const value = opening
    .times(duration - days)
    .plus(closing.times(days))
    .dividedBy(duration)
    .toDecimalPlaces(18);
  const minimum = basis.times(decimalField(entry, 'residualPercent', '0')).dividedBy(100);
  return ExactDecimal.max(minimum, ExactDecimal.min(basis, value));
}

/** Match PhysicalAssetTimeline. Each movement date has a chart point with the cumulative increase. */
function increaseAsOf(
  history: AssetValuationHistory,
  date: string,
  reference?: AssetValuation
): Decimal {
  const sample = history.points
    .slice()
    .reverse()
    .find(point => point.date <= date);
  const cumulative = sample ? decimalField(sample, 'automaticIncrease', '0') : '0';
  return new ExactDecimal(cumulative).minus(
    reference ? decimalField(reference, 'includedIncrease', '0') : 0
  );
}

/** Mirrors PhysicalDepreciation. Calendar days in UTC avoid daylight saving offsets. */
export function automaticEstimate(
  input: EstimateInput,
  date: string,
  period?: Period
): string | null {
  const gift = input.acquisitionType === 'GIFT' ? input.receivedValue : '0';
  if (
    input.acquisitionType === 'PLANNED' ||
    !gift ||
    !isValidDecimalString(gift) ||
    !isValidDecimalString(input.quantity) ||
    !isValidDecimalString(input.purchasePrice)
  )
    return null;

  const acquired = new Date(input.purchaseDate);
  const asOf = new Date(date);
  const start = period ? new Date(period.start) : acquired;
  const quantity = new ExactDecimal(input.quantity);
  if (!(asOf >= start && start >= acquired) || !quantity.gt(0)) return null;
  const saved = period?.entry?.valuationMode === 'AUTOMATIC' ? period.entry : undefined;
  const basis =
    saved?.depreciationBasis != null && !period?.acquisitionChanged
      ? new ExactDecimal(decimalField(saved, 'depreciationBasis'))
      : quantity.times(input.purchasePrice).plus(gift);
  if (!basis.gt(0)) return null;
  const reference = period && referenceValuation(input.purchaseDate, period);
  const increase = period ? increaseAsOf(period.history, date, reference) : 0;
  const factor = conditionFactor[input.condition || 'GOOD'];
  if (saved?.depreciationRate != null) {
    return savedEstimate(saved, basis, factor, acquired, asOf).plus(increase).toFixed();
  }

  const amount = reference ? new ExactDecimal(decimalField(reference, 'value')) : basis;
  const years = halfValueYears[input.type];
  if (!years) return holdsValue(input.type) ? amount.plus(increase).toFixed() : null;
  const halfLife = new ExactDecimal(years).times(factor);
  const weight = (day: Date): Decimal => halfLife.plus(age(acquired, day));
  const observed = reference ? new Date(reference.effectiveDate) : acquired;
  // The backend stores the period's opening amount at the money precision boundary.
  const opening = amount.times(weight(observed)).dividedBy(weight(start)).toDecimalPlaces(18);
  return opening
    .times(weight(start))
    .dividedBy(weight(asOf))
    .toDecimalPlaces(18)
    .plus(increase)
    .toFixed();
}
