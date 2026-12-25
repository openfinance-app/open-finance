package org.openfinance.util;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.NavigableMap;
import java.util.TreeMap;
import java.util.TreeSet;
import org.openfinance.dto.AssetValuationHistory;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetValuationMode;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.PhysicalAssetValuation;
import org.openfinance.entity.Transaction;

/** Evaluates the same dated changes for the item chart and historical net worth. */
public final class PhysicalAssetTimeline {
    private final Asset asset;
    private final List<Transaction> improvements;
    private final NavigableMap<LocalDate, BigDecimal> cumulativeIncreases = new TreeMap<>();
    private final NavigableMap<LocalDate, PhysicalAssetValuation> changes = new TreeMap<>();
    private final NavigableMap<LocalDate, PhysicalAssetValuation> appraisals = new TreeMap<>();

    public PhysicalAssetTimeline(
            Asset asset, List<PhysicalAssetValuation> entries, List<Transaction> transactions) {
        this.asset = asset;
        this.improvements =
                transactions.stream()
                        .filter(tx -> asset.getId().equals(tx.getAssetId()))
                        .filter(tx -> !Boolean.TRUE.equals(tx.getIsDeleted()))
                        .filter(tx -> tx.getMovementType() == MovementType.CAPITAL_IMPROVEMENT)
                        .toList();
        for (Transaction tx : improvements)
            cumulativeIncreases.merge(
                    tx.getDate(), ValuationContributions.amount(tx), BigDecimal::add);
        BigDecimal running = BigDecimal.ZERO;
        for (Map.Entry<LocalDate, BigDecimal> day : cumulativeIncreases.entrySet()) {
            running = running.add(day.getValue());
            day.setValue(running);
        }
        // Entries are ordered by effective date and ID. A same-day correction wins.
        entries.forEach(entry -> changes.put(entry.getEffectiveDate(), entry));
        // A known acquisition with no rows uses its opening value until the first valuation.
        if (changes.isEmpty() && asset.getValuationEffectiveDate() == null) {
            PhysicalAssetValuation legacy = legacyEntry();
            changes.put(legacy.getEffectiveDate(), legacy);
        }
        changes.forEach(
                (day, value) -> {
                    if (value.getValuationMode() == AssetValuationMode.MANUAL)
                        appraisals.put(day, value);
                });
    }

    /** Existing encrypted totals already include movements recorded after the last appraisal. */
    private PhysicalAssetValuation legacyEntry() {
        LocalDateTime recorded = asset.getValuationRecordedAt();
        LocalDate date =
                recorded == null ? ReportingClock.today() : ReportingClock.dateOf(recorded);
        if (date.isBefore(asset.getPurchaseDate())) date = asset.getPurchaseDate();
        BigDecimal value = asset.getTotalValue();
        if (recorded != null) {
            for (Transaction tx : improvements) {
                if (ValuationContributions.applies(tx.getDate(), tx.getCreatedAt(), date, recorded))
                    value = value.subtract(ValuationContributions.amount(tx));
            }
        }
        return PhysicalAssetValuation.builder()
                .userId(asset.getUserId())
                .assetId(asset.getId())
                .valuationMode(AssetValuationMode.MANUAL)
                .recordedValue(value.max(BigDecimal.ZERO))
                .effectiveDate(date)
                .createdAt(recorded == null ? LocalDateTime.now() : recorded)
                .build();
    }

    public PhysicalAssetValuation latest() {
        return changes.isEmpty() ? null : changes.lastEntry().getValue();
    }

    public PhysicalAssetValuation on(LocalDate date) {
        return changes.get(date);
    }

    public PhysicalDepreciation depreciation(PhysicalAssetValuation change) {
        return change.getUsefulLifeYears() != null
                ? PhysicalDepreciation.legacy(asset.getType(), null, null)
                : PhysicalDepreciation.forType(
                        asset.getType(), change.getDepreciationRate(), change.getResidualPercent());
    }

    /** A correction on the same day replaces that day's appraisal. Never look ahead. */
    public PhysicalAssetValuation reference(PhysicalAssetValuation change) {
        if (!depreciation(change).followsAppraisals()) return null;
        Map.Entry<LocalDate, PhysicalAssetValuation> prior =
                appraisals.lowerEntry(change.getEffectiveDate());
        return prior == null || prior.getKey().isBefore(asset.getPurchaseDate())
                ? null
                : prior.getValue();
    }

    /** The next independent appraisal ends a manual value's effect on automatic periods. */
    public LocalDate nextIndependent(PhysicalAssetValuation change) {
        return change.getValuationMode() == AssetValuationMode.MANUAL
                ? appraisals.higherKey(change.getEffectiveDate())
                : nextChange(change.getEffectiveDate());
    }

    /** The active asset caches this same total so portfolio reads need no history queries. */
    public BigDecimal startingAmount(PhysicalAssetValuation change) {
        PhysicalDepreciation model = depreciation(change);
        if (!model.followsAppraisals()) return change.getRecordedValue();
        PhysicalAssetValuation observed = reference(change);
        LocalDate acquired = asset.getPurchaseDate();
        return model.estimateFrom(
                observed == null ? change.getRecordedValue() : observed.getRecordedValue(),
                acquired,
                observed == null ? acquired : observed.getEffectiveDate(),
                change.getEffectiveDate().isBefore(acquired) ? acquired : change.getEffectiveDate(),
                change.getCondition());
    }

    public LocalDate nextChange(LocalDate date) {
        return changes.higherKey(date);
    }

    public BigDecimal valueAt(LocalDate date) {
        if (date.isBefore(asset.getPurchaseDate())) return BigDecimal.ZERO;
        Map.Entry<LocalDate, PhysicalAssetValuation> entry = changes.floorEntry(date);
        if (entry == null) {
            BigDecimal initial =
                    asset.getAcquisitionType() == AcquisitionType.GIFT
                            ? asset.getReceivedValue()
                            : asset.getPurchasePrice().multiply(asset.getQuantity());
            return (initial == null ? BigDecimal.ZERO : initial).add(increases(date, null));
        }
        return value(entry.getValue(), date);
    }

    public BigDecimal value(PhysicalAssetValuation entry, LocalDate date) {
        if (entry.getValuationMode() == AssetValuationMode.AUTOMATIC) {
            BigDecimal amount =
                    depreciation(entry)
                            .estimateFrom(
                                    startingAmount(entry),
                                    asset.getPurchaseDate(),
                                    entry.getEffectiveDate(),
                                    date,
                                    entry.getCondition());
            return amount.add(increases(date, reference(entry)));
        }
        return entry.getRecordedValue().add(increases(date, entry)).max(BigDecimal.ZERO);
    }

    public static BigDecimal totalIncrease(List<Transaction> movements, LocalDate date) {
        return movements.stream()
                .filter(tx -> !Boolean.TRUE.equals(tx.getIsDeleted()))
                .filter(tx -> tx.getMovementType() == MovementType.CAPITAL_IMPROVEMENT)
                .filter(tx -> !tx.getDate().isAfter(date))
                .map(ValuationContributions::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    public BigDecimal increases(LocalDate date, PhysicalAssetValuation manual) {
        if (manual == null) {
            Map.Entry<LocalDate, BigDecimal> day = cumulativeIncreases.floorEntry(date);
            return day == null ? BigDecimal.ZERO : day.getValue();
        }
        BigDecimal total = BigDecimal.ZERO;
        for (Transaction tx : improvements) {
            if (tx.getDate().isAfter(date)) continue;
            if (!ValuationContributions.applies(
                    tx.getDate(),
                    tx.getCreatedAt(),
                    manual.getEffectiveDate(),
                    manual.getCreatedAt())) continue;
            total = total.add(ValuationContributions.amount(tx));
        }
        return total;
    }

    public AssetValuationHistory history() {
        LocalDate start = asset.getPurchaseDate();
        LocalDate end = asset.getSoldDate() != null ? asset.getSoldDate() : ReportingClock.today();
        List<AssetValuationHistory.Entry> entries = new ArrayList<>();
        for (PhysicalAssetValuation change : changes.descendingMap().values()) {
            LocalDate date = change.getEffectiveDate();
            if (date.isAfter(end) || date.isBefore(start)) continue;
            boolean automatic = change.getValuationMode() == AssetValuationMode.AUTOMATIC;
            BigDecimal amount = automatic ? value(change, date) : change.getRecordedValue();
            PhysicalDepreciation settings = automatic ? depreciation(change) : null;
            entries.add(
                    new AssetValuationHistory.Entry(
                            change.getId(),
                            date,
                            change.getValuationMode(),
                            amount,
                            automatic ? settings.annualRate() : null,
                            automatic ? settings.residualPercent() : null,
                            automatic ? change.getRecordedValue() : null,
                            change.getCondition(),
                            automatic
                                    ? null
                                    : increases(date, null).subtract(increases(date, change))));
        }
        List<AssetValuationHistory.Point> points =
                dates(start, end).stream()
                        .map(
                                date -> {
                                    LocalDate key = changes.floorKey(date);
                                    AssetValuationMode mode =
                                            key == null
                                                    ? AssetValuationMode.MANUAL
                                                    : changes.get(key).getValuationMode();
                                    return new AssetValuationHistory.Point(
                                            date, valueAt(date), mode, increases(date, null));
                                })
                        .toList();
        return new AssetValuationHistory(asset.getCurrency(), end, entries, points);
    }

    /** Include each side of a step and sample long automatic periods without writing daily rows. */
    private TreeSet<LocalDate> dates(LocalDate start, LocalDate end) {
        if (end.isBefore(start)) return new TreeSet<>();
        TreeSet<LocalDate> dates = new TreeSet<>(changes.keySet());
        dates.addAll(cumulativeIncreases.keySet());
        dates.removeIf(date -> date.isBefore(start) || date.isAfter(end));
        for (LocalDate day : List.copyOf(dates)) {
            if (day.isAfter(start)) dates.add(day.minusDays(1));
        }
        dates.add(start);
        dates.add(end);
        long step = Math.max(1, ChronoUnit.DAYS.between(start, end) / 180);
        for (PhysicalAssetValuation entry : changes.values()) {
            if (entry.getValuationMode() != AssetValuationMode.AUTOMATIC) continue;
            LocalDate from =
                    entry.getEffectiveDate().isBefore(start) ? start : entry.getEffectiveDate();
            LocalDate next = nextChange(entry.getEffectiveDate());
            LocalDate until = next == null || next.isAfter(end) ? end : next.minusDays(1);
            if (from.isAfter(until)) continue;
            for (LocalDate day = from; day.isBefore(until); day = day.plusDays(step))
                dates.add(day);
            // Include anniversaries in the chart as well as the regular samples.
            if (until.getYear() - start.getYear() <= 100) {
                for (int year = 1; year <= until.getYear() - start.getYear(); year++) {
                    LocalDate anniversary = start.plusYears(year);
                    if (!anniversary.isBefore(from) && !anniversary.isAfter(until))
                        dates.add(anniversary);
                }
            }
        }
        return dates;
    }
}
