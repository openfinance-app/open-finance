package org.openfinance.dto;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.Map;
import java.util.Set;

/**
 * Totals for the complete matching set. Amounts use the reporting currency unless marked native.
 */
public final class PortfolioTotals {
    private PortfolioTotals() {}

    public record CurrencyBalance(BigDecimal nativeTotal, BigDecimal baseCurrencyTotal) {}

    /** A missing total means at least one account could not be converted. */
    public record Accounts(
            int count,
            String currency,
            BigDecimal totalBalance,
            Map<String, CurrencyBalance> byCurrency) {}

    public record PriceUpdates(int count, int staleCount, LocalDateTime latest) {}

    public record Assets(
            int count,
            String currency,
            int assetCount,
            BigDecimal totalValue,
            BigDecimal totalCost,
            BigDecimal totalGain,
            BigDecimal gainPct,
            boolean hasPerformance,
            int excludedFromPerformance,
            Set<String> missingCurrencies,
            String bestName,
            BigDecimal bestGainPercentage,
            PriceUpdates priceUpdates) {}

    public record Properties(
            int count,
            String currency,
            BigDecimal totalValue,
            BigDecimal totalMortgageDebt,
            BigDecimal totalEquity,
            BigDecimal totalRentalIncome,
            int excludedCount) {}

    public record Liabilities(
            int count,
            String currency,
            BigDecimal totalBalance,
            BigDecimal totalPrincipal,
            BigDecimal totalMinimumPayment,
            int missingPayments,
            int interestBearingCount,
            BigDecimal weightedAverageRate,
            Set<String> excludedCurrencies) {}
}
