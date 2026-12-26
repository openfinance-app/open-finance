package org.openfinance.service;

import static java.math.BigDecimal.ZERO;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDateTime;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import org.openfinance.dto.AccountResponse;
import org.openfinance.dto.AssetResponse;
import org.openfinance.dto.LiabilityResponse;
import org.openfinance.dto.PortfolioTotals;
import org.openfinance.dto.RealEstatePropertyResponse;
import org.openfinance.entity.AcquisitionType;

/** Aggregate the same decrypted, dated and converted values as the rows, before pagination. */
final class PortfolioTotalsCalculator {
    private PortfolioTotalsCalculator() {}

    static PortfolioTotals.Accounts accounts(List<AccountResponse> accounts, String base) {
        Map<String, PortfolioTotals.CurrencyBalance> groups = new TreeMap<>();
        BigDecimal grandTotal = ZERO;
        for (AccountResponse account : accounts) {
            String currency = account.getCurrency();
            BigDecimal nativeAmount = account.getBalance();
            BigDecimal converted =
                    base.equals(currency)
                            ? nativeAmount
                            : Boolean.TRUE.equals(account.getIsConverted())
                                            && base.equals(account.getBaseCurrency())
                                    ? account.getBalanceInBaseCurrency()
                                    : null;
            grandTotal = addIfComplete(grandTotal, converted);
            groups.merge(
                    currency,
                    new PortfolioTotals.CurrencyBalance(nativeAmount, converted),
                    (left, right) ->
                            new PortfolioTotals.CurrencyBalance(
                                    addIfComplete(left.nativeTotal(), right.nativeTotal()),
                                    addIfComplete(
                                            left.baseCurrencyTotal(), right.baseCurrencyTotal())));
        }
        return new PortfolioTotals.Accounts(accounts.size(), base, grandTotal, groups);
    }

    private static BigDecimal addIfComplete(BigDecimal current, BigDecimal next) {
        return current == null || next == null ? null : current.add(next);
    }

    static PortfolioTotals.Assets assets(List<AssetResponse> assets, String base) {
        BigDecimal value = ZERO;
        BigDecimal cost = ZERO;
        BigDecimal gain = ZERO;
        BigDecimal basis = ZERO;
        int excluded = 0;
        int included = 0;
        Set<String> missing = new TreeSet<>();
        List<AssetResponse> owned =
                assets.stream()
                        .filter(asset -> asset.getAcquisitionType() != AcquisitionType.PLANNED)
                        .filter(asset -> !Boolean.FALSE.equals(asset.getIsActive()))
                        .toList();
        AssetResponse best = bestPerformer(owned);
        for (AssetResponse asset : owned) {
            BigDecimal rate =
                    rate(
                            base,
                            asset.getCurrency(),
                            asset.getBaseCurrency(),
                            asset.getIsConverted(),
                            asset.getExchangeRate());
            if (rate == null) {
                missing.add(asset.getCurrency());
                continue;
            }
            BigDecimal current = assetValue(asset);
            value = value.add(current.multiply(rate));
            cost = cost.add(orZero(asset.getTotalCost()).multiply(rate));
            BigDecimal contribution = asset.getPerformanceBasis();
            if (contribution == null) {
                excluded++;
            } else {
                included++;
                basis = basis.add(contribution.multiply(rate));
                gain = gain.add(current.subtract(contribution).multiply(rate));
            }
        }
        return new PortfolioTotals.Assets(
                assets.size(),
                base,
                owned.size(),
                value,
                cost,
                gain,
                ratio(gain.movePointRight(2), basis),
                included > 0,
                excluded,
                missing,
                best != null ? best.getName() : null,
                best != null ? best.getGainPercentage() : null,
                priceUpdates(assets));
    }

    private static AssetResponse bestPerformer(List<AssetResponse> owned) {
        return owned.stream()
                .filter(asset -> positive(asset.getGainPercentage()))
                .min(
                        Comparator.comparing(AssetResponse::getGainPercentage)
                                .reversed()
                                .thenComparing(
                                        AssetResponse::getName,
                                        Comparator.nullsLast(String.CASE_INSENSITIVE_ORDER)))
                .orElse(null);
    }

    /** Follow the same eligibility as MarketDataService.updateAssetPrices. */
    private static PortfolioTotals.PriceUpdates priceUpdates(List<AssetResponse> assets) {
        LocalDateTime cutoff = LocalDateTime.now().minusHours(24);
        LocalDateTime latest = null;
        int count = 0;
        int stale = 0;
        for (AssetResponse asset : assets) {
            if (Boolean.TRUE.equals(asset.getIsPhysical())
                    || asset.getAcquisitionType() == AcquisitionType.PLANNED
                    || asset.getSymbol() == null
                    || asset.getSymbol().isBlank()) continue;
            count++;
            LocalDateTime updated = asset.getLastUpdated();
            if (updated == null || updated.isBefore(cutoff)) stale++;
            if (updated != null && (latest == null || updated.isAfter(latest))) latest = updated;
        }
        return new PortfolioTotals.PriceUpdates(count, stale, latest);
    }

    private static BigDecimal assetValue(AssetResponse asset) {
        if (asset.getTotalValue() != null) return asset.getTotalValue();
        if (!Boolean.TRUE.equals(asset.getIsPhysical())) return ZERO;
        return asset.getConditionAdjustedValue() != null
                ? asset.getConditionAdjustedValue()
                : orZero(asset.getDepreciatedValue());
    }

    static PortfolioTotals.Properties properties(
            List<RealEstatePropertyResponse> properties, String base) {
        BigDecimal value = ZERO;
        BigDecimal mortgage = ZERO;
        BigDecimal income = ZERO;
        int excluded = 0;
        for (RealEstatePropertyResponse property : properties) {
            if (property.getAcquisitionType() == AcquisitionType.PLANNED) continue;
            BigDecimal rate =
                    rate(
                            base,
                            property.getCurrency(),
                            property.getBaseCurrency(),
                            property.getIsConverted(),
                            property.getExchangeRate());
            BigDecimal current =
                    base.equals(property.getCurrency())
                            ? property.getCurrentValue()
                            : property.getValueInBaseCurrency();
            if (rate == null || current == null) {
                excluded++;
                continue;
            }
            value = value.add(current);
            mortgage = mortgage.add(orZero(property.getAllocatedDebt()).multiply(rate));
            income = income.add(orZero(property.getRentalIncome()).multiply(rate));
        }
        return new PortfolioTotals.Properties(
                properties.size(),
                base,
                value,
                mortgage,
                value.subtract(mortgage),
                income,
                excluded);
    }

    static PortfolioTotals.Liabilities liabilities(
            List<LiabilityResponse> liabilities, String base) {
        BigDecimal balance = ZERO;
        BigDecimal principal = ZERO;
        BigDecimal payments = ZERO;
        BigDecimal weightedRate = ZERO;
        BigDecimal weight = ZERO;
        int missingPayments = 0;
        int interestBearingCount = 0;
        Set<String> excluded = new TreeSet<>();
        for (LiabilityResponse liability : liabilities) {
            BigDecimal rate =
                    rate(
                            base,
                            liability.getCurrency(),
                            liability.getBaseCurrency(),
                            liability.getIsConverted(),
                            liability.getExchangeRate());
            if (rate == null) {
                excluded.add(liability.getCurrency());
                continue;
            }
            BigDecimal current = liability.getCurrentBalance().multiply(rate);
            if (!base.equals(liability.getCurrency())
                    && liability.getBalanceInBaseCurrency() != null) {
                current = liability.getBalanceInBaseCurrency();
            }
            balance = balance.add(current);
            principal = principal.add(liability.getPrincipal().multiply(rate));
            if (positive(liability.getCurrentBalance())) {
                BigDecimal payment = liability.getEffectiveMonthlyPayment();
                if (payment == null) missingPayments++;
                else payments = payments.add(payment.multiply(rate));
            }
            if (positive(liability.getInterestRate()) && positive(current)) {
                interestBearingCount++;
                weightedRate = weightedRate.add(current.multiply(liability.getInterestRate()));
                weight = weight.add(current);
            }
        }
        return new PortfolioTotals.Liabilities(
                liabilities.size(),
                base,
                balance,
                principal,
                payments,
                missingPayments,
                interestBearingCount,
                ratio(weightedRate, weight),
                excluded);
    }

    private static BigDecimal rate(
            String base, String currency, String convertedTo, Boolean converted, BigDecimal rate) {
        if (base.equals(currency)) return BigDecimal.ONE;
        return Boolean.TRUE.equals(converted) && base.equals(convertedTo) && positive(rate)
                ? rate
                : null;
    }

    private static BigDecimal ratio(BigDecimal numerator, BigDecimal denominator) {
        return positive(denominator)
                ? numerator.divide(denominator, 18, RoundingMode.HALF_UP)
                : null;
    }

    private static boolean positive(BigDecimal amount) {
        return amount != null && amount.signum() > 0;
    }

    private static BigDecimal orZero(BigDecimal amount) {
        return amount == null ? ZERO : amount;
    }
}
