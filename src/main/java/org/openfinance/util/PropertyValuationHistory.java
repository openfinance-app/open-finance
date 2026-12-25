package org.openfinance.util;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.openfinance.dto.PropertyValuationHistoryResponse.Estimate;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.RealEstateValueHistory;

/** One effective-date policy for the linked holding, return calculations, chart and net worth. */
public final class PropertyValuationHistory {
    private static final Comparator<RealEstateValueHistory> BY_DATE =
            Comparator.comparing(RealEstateValueHistory::getEffectiveDate)
                    .thenComparing(
                            RealEstateValueHistory::getId,
                            Comparator.nullsLast(Comparator.naturalOrder()));

    private PropertyValuationHistory() {}

    public record Valuation(BigDecimal amount, String currency, Estimate estimate) {}

    /** Preserve appraisals from before the history table existed, even across a metadata edit. */
    public static RealEstateValueHistory unrecorded(
            RealEstateProperty property, List<RealEstateValueHistory> rows) {
        if (!rows.isEmpty()
                || property.getCurrentValueDecimal() == null
                || property.getCurrentValueDecimal().compareTo(openingValue(property)) == 0)
            return null;
        LocalDate last =
                property.getSoldDate() == null ? ReportingClock.today() : property.getSoldDate();
        LocalDate date =
                property.getUpdatedAt() == null
                        ? last
                        : ReportingClock.dateOf(property.getUpdatedAt());
        if (date.isAfter(last)) date = last;
        if (property.getPurchaseDate() != null && date.isBefore(property.getPurchaseDate()))
            date = property.getPurchaseDate();
        return RealEstateValueHistory.builder()
                .propertyId(property.getId())
                .userId(property.getUserId())
                .effectiveDate(date)
                .currency(property.getCurrency())
                .currencyId(property.getCurrencyId())
                .recordedValue(property.getCurrentValue())
                .createdAt(property.getUpdatedAt())
                .build();
    }

    /** A gift's acquisition costs affect returns, but are not its received market value. */
    public static BigDecimal openingValue(RealEstateProperty property) {
        if (property.getAcquisitionType() == AcquisitionType.PLANNED) return BigDecimal.ZERO;
        BigDecimal value =
                property.getAcquisitionType() == AcquisitionType.GIFT
                        ? property.getReceivedValue()
                        : property.getPurchasePriceDecimal();
        return Objects.requireNonNullElse(value, BigDecimal.ZERO);
    }

    public static RealEstateValueHistory latest(
            List<RealEstateValueHistory> history, LocalDate date) {
        return history.stream()
                .filter(h -> !h.isAdjustment() && !h.getEffectiveDate().isAfter(date))
                .max(BY_DATE)
                .orElse(null);
    }

    public static Valuation atDate(
            RealEstateProperty property, List<RealEstateValueHistory> history, LocalDate date) {
        RealEstateValueHistory active = latest(history, date);
        // An automatic switch is a method change. Only independent appraisals absorb improvements.
        HousingPriceIndex index = active == null ? null : active.index();
        RealEstateValueHistory anchor =
                index == null
                        ? active
                        : history.stream()
                                .filter(
                                        h ->
                                                !h.isAdjustment()
                                                        && h.getMarketIndex() == null
                                                        && h.getEffectiveDate()
                                                                .isBefore(
                                                                        active.getEffectiveDate()))
                                .max(BY_DATE)
                                .orElse(null);
        BigDecimal basis =
                anchor == null ? openingValue(property) : new BigDecimal(anchor.getRecordedValue());
        String currency = anchor == null ? property.getCurrency() : anchor.getCurrency();
        BigDecimal improvements = additions(history, date, anchor, currency);
        LocalDate reference =
                anchor == null ? property.getPurchaseDate() : anchor.getEffectiveDate();
        Estimate estimate =
                index == null
                        ? null
                        : estimate(index, reference, basis, date, improvements, currency);
        BigDecimal amount =
                estimate == null ? basis.add(improvements).max(BigDecimal.ZERO) : estimate.value();
        return new Valuation(amount, currency, estimate);
    }

    private static Estimate estimate(
            HousingPriceIndex series,
            LocalDate reference,
            BigDecimal basis,
            LocalDate date,
            BigDecimal improvements,
            String currency) {
        Map.Entry<LocalDate, BigDecimal> start = series.observations().floorEntry(reference);
        Map.Entry<LocalDate, BigDecimal> end = series.observations().floorEntry(date);
        // No extrapolation across an unpublished quarter or before coverage starts.
        if (start == null
                || end == null
                || basis.signum() <= 0
                || !"EUR".equalsIgnoreCase(currency)) return null;
        BigDecimal indexed =
                start.getValue().compareTo(end.getValue()) == 0
                        ? basis
                        : basis.multiply(end.getValue())
                                .divide(start.getValue(), 2, RoundingMode.HALF_UP);
        return new Estimate(
                series.code(),
                series.published(),
                reference,
                basis,
                start.getKey(),
                start.getValue(),
                end.getKey(),
                end.getValue(),
                improvements,
                indexed.add(improvements).max(BigDecimal.ZERO),
                currency);
    }

    public static Valuation current(
            RealEstateProperty property, List<RealEstateValueHistory> history) {
        return atDate(property, history, ReportingClock.today());
    }

    private static BigDecimal additions(
            List<RealEstateValueHistory> history,
            LocalDate date,
            RealEstateValueHistory anchor,
            String currency) {
        BigDecimal amount = BigDecimal.ZERO;
        for (RealEstateValueHistory entry : history) {
            if (!entry.isAdjustment() || entry.getEffectiveDate().isAfter(date)) continue;
            boolean applies =
                    anchor == null
                            || ValuationContributions.applies(
                                    entry.getEffectiveDate(),
                                    entry.getMovementRecordedAt() != null
                                            ? entry.getMovementRecordedAt()
                                            : entry.getCreatedAt(),
                                    anchor.getEffectiveDate(),
                                    anchor.getCreatedAt())
                            || (entry.getCreatedAt() == null
                                    && entry.getMovementRecordedAt() == null
                                    && entry.getId() > anchor.getId());
            if (!applies) continue;
            if (!currency.equalsIgnoreCase(entry.getCurrency())) {
                throw new IllegalStateException(
                        "Property valuation adjustments must use the valuation currency");
            }
            amount = amount.add(new BigDecimal(entry.getRecordedValue()));
        }
        return amount;
    }
}
