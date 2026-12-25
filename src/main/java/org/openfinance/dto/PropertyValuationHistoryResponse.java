package org.openfinance.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.openfinance.entity.AssetValuationMode;

public record PropertyValuationHistoryResponse(
        String currency,
        LocalDate asOf,
        List<Entry> entries,
        List<Point> points,
        Estimate estimate) {
    public record Entry(
            Long id,
            LocalDate effectiveDate,
            AssetValuationMode valuationMode,
            BigDecimal value,
            String currency) {}

    public record Point(LocalDate date, BigDecimal value, AssetValuationMode valuationMode) {}

    public record Estimate(
            String series,
            LocalDate published,
            LocalDate referenceDate,
            BigDecimal referenceValue,
            LocalDate baseQuarter,
            BigDecimal baseIndex,
            LocalDate quarter,
            BigDecimal index,
            BigDecimal improvements,
            BigDecimal value,
            String currency) {}
}
