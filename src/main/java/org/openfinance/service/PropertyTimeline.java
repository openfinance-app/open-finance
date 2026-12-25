package org.openfinance.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import java.util.TreeSet;
import org.openfinance.dto.PropertyValuationHistoryResponse;
import org.openfinance.dto.PropertyValuationHistoryResponse.Entry;
import org.openfinance.dto.PropertyValuationHistoryResponse.Point;
import org.openfinance.entity.AssetValuationMode;
import org.openfinance.entity.LiabilityTranche;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.RealEstateValueHistory;
import org.openfinance.util.PropertyValuationHistory;
import org.openfinance.util.PropertyValuationHistory.Valuation;
import org.openfinance.util.ReportingClock;

/** Keeps user-editable period boundaries separate from cost movements and loan reversals. */
final class PropertyTimeline {
    private final RealEstateProperty property;
    private final NavigableMap<LocalDate, RealEstateValueHistory> changes = new TreeMap<>();
    private final List<RealEstateValueHistory> rows;
    private final Map<Long, LocalDate> reversals = new HashMap<>();

    PropertyTimeline(
            RealEstateProperty property,
            List<RealEstateValueHistory> rows,
            List<LiabilityTranche> tranches) {
        this.property = property;
        this.rows = new ArrayList<>(rows);
        RealEstateValueHistory legacy = PropertyValuationHistory.unrecorded(property, rows);
        if (legacy != null) this.rows.add(legacy);
        for (RealEstateValueHistory row : this.rows) {
            if (!row.isAdjustment())
                changes.merge(row.getEffectiveDate(), row, (a, b) -> a.getId() > b.getId() ? a : b);
        }
        for (LiabilityTranche tranche : tranches)
            if (tranche.getReversedDate() != null)
                reversals.put(tranche.getId(), tranche.getReversedDate());
    }

    RealEstateValueHistory on(LocalDate date) {
        return date == null ? null : changes.get(date);
    }

    List<RealEstateValueHistory> appraisals() {
        return rows.stream().filter(row -> !row.isAdjustment()).toList();
    }

    private List<RealEstateValueHistory> eligible(LocalDate day) {
        return rows.stream()
                .filter(
                        row -> {
                            LocalDate reversal = reversals.get(row.getSourceTrancheId());
                            return reversal == null || reversal.isAfter(day);
                        })
                .toList();
    }

    Valuation preview(RealEstateValueHistory proposed, LocalDate editing) {
        LocalDate start = proposed.getEffectiveDate();
        boolean historical =
                changes.tailMap(start, false).keySet().stream()
                        .anyMatch(date -> !date.equals(editing));
        LocalDate target = historical ? start : ReportingClock.today();
        List<RealEstateValueHistory> test = new ArrayList<>(eligible(target));
        test.removeIf(
                row ->
                        !row.isAdjustment()
                                && (row.getEffectiveDate().equals(start)
                                        || row.getEffectiveDate().equals(editing)));
        test.add(proposed);
        return PropertyValuationHistory.atDate(property, test, target);
    }

    private Valuation at(LocalDate date) {
        return PropertyValuationHistory.atDate(property, eligible(date), date);
    }

    PropertyValuationHistoryResponse history(ExchangeRateService fx) {
        LocalDate start = property.getPurchaseDate();
        LocalDate end =
                property.getSoldDate() == null ? ReportingClock.today() : property.getSoldDate();
        String currency = property.getCurrency();
        List<Entry> entries = new ArrayList<>();
        for (RealEstateValueHistory row : changes.descendingMap().values()) {
            LocalDate date = row.getEffectiveDate();
            if (date.isBefore(start) || date.isAfter(end)) continue;
            if (row.getMarketIndex() == null)
                entries.add(
                        new Entry(
                                row.getId(),
                                date,
                                AssetValuationMode.MANUAL,
                                new BigDecimal(row.getRecordedValue()),
                                row.getCurrency()));
            else {
                Valuation value = at(date);
                entries.add(
                        new Entry(
                                row.getId(),
                                date,
                                AssetValuationMode.AUTOMATIC,
                                value.amount(),
                                value.currency()));
            }
        }
        List<Point> points = new ArrayList<>();
        for (LocalDate day : dates(start, end)) {
            Valuation value = at(day);
            BigDecimal amount =
                    currency.equalsIgnoreCase(value.currency())
                            ? value.amount()
                            : fx.convert(value.amount(), value.currency(), currency, day);
            Map.Entry<LocalDate, RealEstateValueHistory> period = changes.floorEntry(day);
            AssetValuationMode mode =
                    period == null || period.getValue().getMarketIndex() == null
                            ? AssetValuationMode.MANUAL
                            : AssetValuationMode.AUTOMATIC;
            points.add(new Point(day, amount, mode));
        }
        return new PropertyValuationHistoryResponse(
                currency, end, entries, points, at(end).estimate());
    }

    private TreeSet<LocalDate> dates(LocalDate start, LocalDate end) {
        TreeSet<LocalDate> dates = new TreeSet<>(reversals.values());
        for (RealEstateValueHistory row : rows) dates.add(row.getEffectiveDate());
        changes.forEach(
                (day, row) -> {
                    if (row.getMarketIndex() == null) return;
                    LocalDate next = changes.higherKey(day);
                    for (LocalDate quarter : row.index().observations().keySet()) {
                        if (quarter.isAfter(day) && (next == null || quarter.isBefore(next)))
                            dates.add(quarter);
                    }
                });
        dates.removeIf(day -> day.isBefore(start) || day.isAfter(end));
        dates.add(start);
        dates.add(end);
        return dates;
    }
}
