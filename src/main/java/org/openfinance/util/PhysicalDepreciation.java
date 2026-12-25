package org.openfinance.util;

import java.math.BigDecimal;
import java.math.MathContext;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import org.openfinance.entity.AssetCondition;
import org.openfinance.entity.AssetType;

/**
 * An age curve for physical items. Prices normally fall fastest early in ownership. An appraisal
 * replaces the starting price without making the item new again. Rates are only present for
 * previously configured schedules.
 */
public record PhysicalDepreciation(
        AssetType type, BigDecimal annualRate, BigDecimal residualPercent) {
    private static final MathContext PRECISION = new MathContext(80, RoundingMode.HALF_UP);

    public static PhysicalDepreciation forType(AssetType type, BigDecimal rate, BigDecimal floor) {
        return rate == null && floor == null
                ? new PhysicalDepreciation(type, null, null)
                : legacy(type, rate, floor);
    }

    /** Existing schedules retain their original calculation, including the V133 defaults. */
    public static PhysicalDepreciation legacy(AssetType type, BigDecimal rate, BigDecimal floor) {
        int defaultRate =
                switch (type) {
                    case VEHICLE -> 12;
                    case ELECTRONICS -> 25;
                    case FURNITURE -> 10;
                    default -> 5;
                };
        int defaultFloor =
                switch (type) {
                    case VEHICLE -> 20;
                    case ELECTRONICS -> 5;
                    case FURNITURE -> 10;
                    default -> 50;
                };
        return new PhysicalDepreciation(
                type,
                rate == null ? BigDecimal.valueOf(defaultRate) : rate,
                floor == null ? BigDecimal.valueOf(defaultFloor) : floor);
    }

    public boolean followsAppraisals() {
        return annualRate == null;
    }

    public BigDecimal estimate(
            BigDecimal basis, LocalDate acquired, LocalDate date, AssetCondition condition) {
        return estimateFrom(basis, acquired, acquired, date, condition);
    }

    /**
     * The retention curve is H / (H + years held). Its ratio between two dates carries a known
     * price forward. Condition changes the pace of wear, never the price at the reference date.
     * Keep items with no reliable age relationship, such as jewellery, at the last known price.
     */
    public BigDecimal estimateFrom(
            BigDecimal amount,
            LocalDate acquired,
            LocalDate observed,
            LocalDate date,
            AssetCondition condition) {
        if (amount == null || acquired == null || date.isBefore(acquired)) return null;
        if (!followsAppraisals()) return legacyEstimate(amount, acquired, date, condition);
        LocalDate start = observed == null || observed.isBefore(acquired) ? acquired : observed;
        if (!date.isAfter(start) || !type.isDepreciating()) return amount;
        BigDecimal years =
                switch (type) {
                    case VEHICLE -> BigDecimal.valueOf(5);
                    case ELECTRONICS -> new BigDecimal("1.5");
                    case FURNITURE -> BigDecimal.valueOf(4);
                    default -> throw new IllegalStateException("No wear curve for " + type);
                };
        if (condition != null) years = years.multiply(condition.valueMultiplier());
        return amount.multiply(years.add(age(acquired, start)))
                .divide(years.add(age(acquired, date)), 18, RoundingMode.HALF_UP);
    }

    private static BigDecimal age(LocalDate acquired, LocalDate date) {
        int years = date.getYear() - acquired.getYear();
        if (acquired.plusYears(years).isAfter(date)) years--;
        LocalDate start = acquired.plusYears(years);
        long days = ChronoUnit.DAYS.between(start, acquired.plusYears(years + 1L));
        return BigDecimal.valueOf(years)
                .add(
                        BigDecimal.valueOf(ChronoUnit.DAYS.between(start, date))
                                .divide(BigDecimal.valueOf(days), PRECISION));
    }

    private BigDecimal legacyEstimate(
            BigDecimal basis, LocalDate acquired, LocalDate date, AssetCondition condition) {
        if (date.equals(acquired)) return basis;
        int years = date.getYear() - acquired.getYear();
        if (acquired.plusYears(years).isAfter(date)) years--;
        LocalDate start = acquired.plusYears(years);
        LocalDate end = acquired.plusYears(years + 1L);
        long days = ChronoUnit.DAYS.between(start, end);
        long elapsed = ChronoUnit.DAYS.between(start, date);
        BigDecimal factor = BigDecimal.ONE.subtract(annualRate.movePointLeft(2));
        BigDecimal adjustment = condition == null ? BigDecimal.ONE : condition.valueMultiplier();
        BigDecimal balance = basis.multiply(factor.pow(years, PRECISION));
        BigDecimal opening = years == 0 ? basis : balance.multiply(adjustment);
        BigDecimal closing = balance.multiply(factor).multiply(adjustment);
        BigDecimal value =
                opening.multiply(BigDecimal.valueOf(days - elapsed))
                        .add(closing.multiply(BigDecimal.valueOf(elapsed)))
                        .divide(BigDecimal.valueOf(days), 18, RoundingMode.HALF_UP);
        return value.min(basis).max(basis.multiply(residualPercent.movePointLeft(2)));
    }
}
