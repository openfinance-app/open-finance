package org.openfinance.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.openfinance.entity.AssetCondition;
import org.openfinance.entity.AssetValuationMode;

public record AssetValuationHistory(
        String currency, LocalDate asOf, List<Entry> entries, List<Point> points) {

    public record Entry(
            Long id,
            LocalDate effectiveDate,
            AssetValuationMode valuationMode,
            BigDecimal value,
            BigDecimal depreciationRate,
            BigDecimal residualPercent,
            BigDecimal depreciationBasis,
            AssetCondition condition,
            BigDecimal includedIncrease) {}

    /** Cumulative explicit increases allow a preview for any day between chart samples. */
    public record Point(
            LocalDate date,
            BigDecimal value,
            AssetValuationMode valuationMode,
            BigDecimal automaticIncrease) {}
}
