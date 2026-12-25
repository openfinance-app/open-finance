import { describe, expect, it } from 'vitest';
import type { AssetValuation, AssetValuationHistory } from '@/types/asset';
import { automaticEstimate } from '@/utils/physical-depreciation';

const vehicle = {
  type: 'VEHICLE',
  purchasePrice: '15000',
  purchaseDate: '2021-12-24',
  quantity: '1',
} as const;

const tiguan = {
  ...vehicle,
  purchaseDate: '2018-01-20',
  purchasePrice: '26000',
  condition: 'EXCELLENT',
} as const;
const today = '2026-12-25';
const manual: AssetValuation = {
  id: 2,
  effectiveDate: '2026-12-24',
  valuationMode: 'MANUAL',
  value: 15000,
};
const older = { ...manual, id: 1, effectiveDate: '2025-01-24' };
const history: AssetValuationHistory = {
  currency: 'EUR',
  asOf: today,
  entries: [manual, older],
  points: [],
};

describe('automatic physical asset preview', () => {
  it('loses more value early, then slows down without a sudden minimum', () => {
    expect(automaticEstimate(vehicle, vehicle.purchaseDate)).toBe('15000');
    expect(automaticEstimate(vehicle, '2022-12-24')).toBe('12500');
    expect(automaticEstimate(vehicle, '2023-12-24')).toBe('10714.285714285714285714');
    expect(automaticEstimate(vehicle, '2026-12-24')).toBe('7500');
    expect(automaticEstimate(vehicle, '2046-12-24')).toBe('2500');
    expect(automaticEstimate({ ...vehicle, condition: 'POOR' }, '2022-12-24')).toBe('12000');
  });

  it('matches the server for the Tiguan with and without a recent valuation', () => {
    expect(automaticEstimate(tiguan, today)).toBe('9627.071155982802763152');
    expect(automaticEstimate(tiguan, today, { start: today, history })).toBe(
      '14997.101589295203130284'
    );
    expect(automaticEstimate(tiguan, today, { start: today, history, entry: manual })).toBe(
      '12971.112506642191198493'
    );
    expect(automaticEstimate(tiguan, today, { start: manual.effectiveDate, history })).toBe(
      automaticEstimate(tiguan, today, {
        start: manual.effectiveDate,
        history: { ...history, entries: [older] },
      })
    );
    expect(automaticEstimate(tiguan, today, { start: '2025-01-23', history })).toBe(
      automaticEstimate(tiguan, today, {
        start: '2025-01-23',
        history: { ...history, entries: [] },
      })
    );
  });

  it('only adds improvements not already priced into the latest appraisal and respects zero', () => {
    const start = '2026-12-24';
    const period = {
      start,
      history: {
        ...history,
        entries: [{ ...manual, effectiveDate: '2024-12-24', value: 10800, includedIncrease: 50 }],
        points: [
          {
            date: start,
            valuationMode: 'MANUAL' as const,
            value: 0,
            automaticIncrease: 70.5,
            exactValues: { automaticIncrease: '70.500000000000000001' },
          },
        ],
      },
    };
    expect(automaticEstimate(vehicle, start, period)).toBe('8660.500000000000000001');
    period.history.entries[0].value = 0;
    expect(automaticEstimate(vehicle, start, period)).toBe('20.500000000000000001');
  });

  it('uses the real number of days in each year and saved legacy schedules', () => {
    const leap = { ...vehicle, purchaseDate: '2020-02-29', purchasePrice: '4096' };
    const entry: AssetValuation = {
      id: 2,
      effectiveDate: leap.purchaseDate,
      valuationMode: 'AUTOMATIC',
      value: 4096,
      depreciationRate: 12.5,
      residualPercent: 0,
    };
    const period = { start: entry.effectiveDate, history, entry };
    expect(automaticEstimate(leap, '2021-02-28', period)).toBe('3584');
    expect(automaticEstimate(leap, '2024-02-29', period)).toBe('2401');
    expect(
      automaticEstimate(
        { ...vehicle, purchaseDate: '2024-02-28', purchasePrice: '3650' },
        '2024-02-29'
      )
    ).toBe('3648.006553795740032769');
    expect(
      automaticEstimate(tiguan, today, {
        start: today,
        history,
        entry: { ...entry, depreciationRate: 12, residualPercent: 20 },
      })
    ).toBe('8723.783742516634313714');
  });

  it('depreciates all units, using the received gift amount once', () => {
    expect(
      automaticEstimate({ ...vehicle, quantity: '2', type: 'ELECTRONICS' }, '2026-12-24')
    ).toBe('6923.076923076923076923');
    const gift = {
      ...vehicle,
      quantity: '3',
      purchasePrice: '50',
      acquisitionType: 'GIFT',
    } as const;
    expect(automaticEstimate(gift, '2026-12-24')).toBeNull();
    expect(automaticEstimate({ ...gift, receivedValue: '1000' }, '2026-12-24')).toBe('575');
  });

  it('keeps jewellery and collectibles at their last known price and rejects incomplete or future acquisitions', () => {
    expect(automaticEstimate({ ...vehicle, type: 'JEWELRY' }, '2022-12-24')).toBe('15000');
    expect(
      automaticEstimate({ ...tiguan, type: 'COLLECTIBLE' }, today, { start: today, history })
    ).toBe('15000');
    expect(automaticEstimate({ ...vehicle, type: 'FURNITURE' }, '2022-12-24')).toBe('12000');
    expect(automaticEstimate({ ...vehicle, acquisitionType: 'PLANNED' }, '2026-12-24')).toBeNull();
    expect(automaticEstimate(vehicle, '2020-12-24')).toBeNull();
    expect(automaticEstimate({ ...vehicle, quantity: '' }, '2026-12-24')).toBeNull();
    expect(automaticEstimate({ ...vehicle, purchasePrice: '0' }, '2026-12-24')).toBeNull();
  });
});
