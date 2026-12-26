import { z } from 'zod';

const count = z.number().int().nonnegative();
const currency = z.string().min(1);
const exactValues = z
  .record(z.string(), z.string().regex(/^-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?$/))
  .optional();
const portfolio = z.object({ count, currency, exactValues });
const currencyBalance = z.object({
  nativeTotal: z.number(),
  baseCurrencyTotal: z.number().nullish(),
  exactValues,
});
const priceUpdates = z.object({
  count,
  staleCount: count,
  latest: z.string().nullish(),
});

// An incomplete response must follow the same retry path as a failed totals request.
// Missing conversions can still be valid and are explained beside the affected amount.
export const portfolioSchemas = {
  accounts: portfolio.extend({
    totalBalance: z.number().nullish(),
    byCurrency: z.record(currency, currencyBalance),
  }),
  assets: portfolio.extend({
    priceUpdates,
    assetCount: count,
    totalValue: z.number(),
    totalCost: z.number(),
    totalGain: z.number(),
    gainPct: z.number().nullish(),
    hasPerformance: z.boolean(),
    excludedFromPerformance: count,
    missingCurrencies: z.array(currency),
    bestName: z.string().nullish(),
    bestGainPercentage: z.number().nullish(),
  }),
  realEstate: portfolio.extend({
    totalValue: z.number(),
    totalMortgageDebt: z.number(),
    totalEquity: z.number(),
    totalRentalIncome: z.number(),
    excludedCount: count,
  }),
  liabilities: portfolio.extend({
    totalBalance: z.number(),
    totalPrincipal: z.number(),
    totalMinimumPayment: z.number(),
    missingPayments: count,
    interestBearingCount: count,
    weightedAverageRate: z.number().nullish(),
    excludedCurrencies: z.array(currency),
  }),
};

export type CurrencyBalance = z.infer<typeof currencyBalance>;
export type PriceUpdates = z.infer<typeof priceUpdates>;
export type PortfolioTotals = {
  [K in keyof typeof portfolioSchemas]: z.infer<(typeof portfolioSchemas)[K]>;
};
export type AccountTotals = PortfolioTotals['accounts'];
export type AssetTotals = PortfolioTotals['assets'];
export type PropertyTotals = PortfolioTotals['realEstate'];
export type LiabilityTotals = PortfolioTotals['liabilities'];
