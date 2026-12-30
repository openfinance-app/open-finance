package org.openfinance.service;

import static org.openfinance.entity.RealEstateValueHistory.HoldingOrigin.CONVERSION;
import static org.openfinance.entity.RealEstateValueHistory.HoldingOrigin.INDEPENDENT;
import static org.openfinance.entity.RealEstateValueHistory.HoldingOrigin.POSITION;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Comparator;
import java.util.List;
import java.util.NavigableMap;
import java.util.Objects;
import lombok.RequiredArgsConstructor;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetPriceHistory;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.RealEstateValueHistory;
import org.openfinance.entity.RealEstateValueHistory.HoldingOrigin;
import org.openfinance.entity.Transaction;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.repository.AssetPriceHistoryRepository;
import org.openfinance.repository.PropertyConversionReceiptRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.RealEstateValueHistoryRepository;
import org.openfinance.util.ImportedPropertyValuations;
import org.openfinance.util.ImportedPropertyValuations.Point;
import org.openfinance.util.InvestmentHoldings;
import org.openfinance.util.InvestmentHoldings.Position;
import org.openfinance.util.MoneyPrecision;
import org.openfinance.util.ReportingClock;
import org.springframework.stereotype.Component;

/**
 * Replays the converted holding inside the transfer edit, keeping independent appraisals intact.
 */
@Component
@RequiredArgsConstructor
class ConvertedPropertyRevaluation {
    private final PropertyConversionReceiptRepository conversions;
    private final RealEstateRepository properties;
    private final RealEstateValueHistoryRepository valuations;
    private final AssetPriceHistoryRepository prices;
    private final RealEstateService realEstate;

    private record Projection(Position holding, NavigableMap<LocalDate, Point> values) {}

    void rebuild(
            Asset mirror,
            Transaction previous,
            Transaction current,
            List<Transaction> transactions) {
        Long user = mirror.getUserId();
        RealEstateProperty property =
                properties
                        .findByAssetIdAndUserId(mirror.getId(), user)
                        .filter(
                                p ->
                                        conversions.existsByUserIdAndAssetIdAndPropertyId(
                                                user, mirror.getId(), p.getId()))
                        .orElse(null);
        // Legacy receipts without a conversion still support date-only corrections.
        if (property == null && previous.getAmount().compareTo(current.getAmount()) == 0) return;
        if (property == null
                || property.getSoldDate() != null
                || !property.getCurrency().equals(mirror.getCurrency())
                || mirror.getQuantity().compareTo(BigDecimal.ONE) != 0) throw unavailable();
        List<RealEstateValueHistory> rows =
                valuations.findByPropertyIdAndUserIdOrderByEffectiveDateAsc(property.getId(), user);
        LocalDate conversion =
                rows.stream()
                        .filter(row -> row.getHoldingOrigin() == CONVERSION)
                        .map(RealEstateValueHistory::getEffectiveDate)
                        .findFirst()
                        .orElseGet(() -> ReportingClock.dateOf(property.getCreatedAt()));
        if (current.getDate().isAfter(conversion)) throw unavailable();
        List<AssetPriceHistory> quotes =
                prices.findByAssetIdAndUserIdOrderByPriceDateAsc(mirror.getId(), user);
        List<Transaction> original =
                transactions.stream()
                        .map(tx -> tx.getId().equals(previous.getId()) ? previous : tx)
                        .toList();
        Projection before = project(mirror, original, quotes, conversion);
        Projection after = project(mirror, transactions, quotes, conversion);
        updateValuations(property, rows, conversion, before, after);
        realEstate.synchronizeAcquisitionCost(
                property, mirror, after.holding().cost().subtract(before.holding().cost()));
    }

    private Projection project(
            Asset mirror,
            List<Transaction> transactions,
            List<AssetPriceHistory> quotes,
            LocalDate conversion) {
        List<Transaction> movements =
                transactions.stream()
                        .sorted(
                                Comparator.comparing(Transaction::getDate)
                                        .thenComparing(Transaction::getId))
                        .toList();
        Position position = InvestmentHoldings.at(mirror, movements, LocalDate.MAX);
        if (position.quantity().signum() <= 0) throw unavailable();
        return new Projection(
                position,
                ImportedPropertyValuations.positions(mirror, movements, quotes, conversion));
    }

    private void updateValuations(
            RealEstateProperty property,
            List<RealEstateValueHistory> rows,
            LocalDate conversion,
            Projection before,
            Projection after) {
        for (RealEstateValueHistory row : rows) {
            HoldingOrigin origin = origin(row, property, before.values(), conversion);
            if (origin == INDEPENDENT) continue;
            row.setHoldingOrigin(origin);
            if (origin == CONVERSION) {
                BigDecimal total =
                        new BigDecimal(row.getRecordedValue())
                                .multiply(after.holding().quantity())
                                .divide(
                                        before.holding().quantity(),
                                        MoneyPrecision.CALCULATION_CONTEXT);
                row.setRecordedValue(MoneyPrecision.calculated(total).toPlainString());
            } else {
                updatePosition(row, before.values(), after.values());
            }
        }
        addNewDates(property, rows, conversion, before.values(), after.values());
    }

    private HoldingOrigin origin(
            RealEstateValueHistory row,
            RealEstateProperty property,
            NavigableMap<LocalDate, Point> before,
            LocalDate conversion) {
        if (row.isAdjustment() || row.getSourceTrancheId() != null || row.getMarketIndex() != null)
            return INDEPENDENT;
        if (row.getHoldingOrigin() != null) return row.getHoldingOrigin();
        // Older conversions have no origin flag. Require both the conversion timestamp's day
        // and the exact reconstructed amount, currency and date before touching such a row.
        if (!row.getCreatedAt().toLocalDate().equals(property.getCreatedAt().toLocalDate()))
            return INDEPENDENT;
        boolean closing = row.getEffectiveDate().equals(conversion);
        LocalDate date = closing ? before.floorKey(conversion) : row.getEffectiveDate();
        Point expected = date == null ? null : before.get(date);
        if (expected == null
                || !expected.currency().equals(row.getCurrency())
                || expected.value().compareTo(new BigDecimal(row.getRecordedValue())) != 0)
            return INDEPENDENT;
        return closing ? CONVERSION : POSITION;
    }

    private void updatePosition(
            RealEstateValueHistory row,
            NavigableMap<LocalDate, Point> before,
            NavigableMap<LocalDate, Point> after) {
        LocalDate date = row.getEffectiveDate();
        Point next = after.get(date);
        if (Objects.equals(before.get(date), next)) return;
        if (next != null) {
            row.setRecordedValue(next.value().toPlainString());
            row.setCurrency(next.currency());
        } else if (before.containsKey(date)) {
            valuations.delete(row);
        }
    }

    /** A simultaneous date correction may introduce a new valuation boundary. */
    private void addNewDates(
            RealEstateProperty property,
            List<RealEstateValueHistory> rows,
            LocalDate conversion,
            NavigableMap<LocalDate, Point> before,
            NavigableMap<LocalDate, Point> after) {
        for (Point point : after.values()) {
            if (!point.date().isBefore(conversion)
                    || before.containsKey(point.date())
                    || rows.stream()
                            .anyMatch(
                                    r ->
                                            !r.isAdjustment()
                                                    && point.date().equals(r.getEffectiveDate())))
                continue;
            valuations.save(
                    RealEstateValueHistory.builder()
                            .propertyId(property.getId())
                            .userId(property.getUserId())
                            .effectiveDate(point.date())
                            .currency(point.currency())
                            .holdingOrigin(POSITION)
                            .recordedValue(point.value().toPlainString())
                            .build());
        }
    }

    private InvalidTransactionException unavailable() {
        return InvalidTransactionException.investment(
                "propertyConversion.managed",
                "Check the converted holding before changing this transfer");
    }
}
