package org.openfinance.util;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetCondition;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.AssetValuationMode;
import org.openfinance.entity.PhysicalAssetValuation;

class PhysicalDepreciationTest {
    private static final LocalDate PURCHASE = LocalDate.of(2024, 2, 28);

    private Asset car() {
        return Asset.builder()
                .id(9L)
                .type(AssetType.VEHICLE)
                .quantity(new BigDecimal("2"))
                .purchasePrice(new BigDecimal("1825"))
                .purchaseDate(PURCHASE)
                .currentPrice(BigDecimal.ZERO)
                .valuationMode(AssetValuationMode.AUTOMATIC)
                .build();
    }

    private ReportingClock.Scope at(String instant) {
        return ReportingClock.use(Clock.fixed(Instant.parse(instant), ZoneId.of("Europe/Paris")));
    }

    @Test
    void valueRollsOverOnTheUsersCalendarAndTheChartFollowsWithoutRewritingTheAsset() {
        Asset car = car();
        PhysicalAssetValuation start =
                PhysicalAssetValuation.builder()
                        .assetId(9L)
                        .effectiveDate(PURCHASE)
                        .valuationMode(AssetValuationMode.AUTOMATIC)
                        .recordedValue(car.acquisitionBasis())
                        .build();
        PhysicalAssetTimeline history = new PhysicalAssetTimeline(car, List.of(start), List.of());
        try (ReportingClock.Scope ignored = at("2024-02-28T22:59:59Z")) {
            assertThat(car.getTotalValue()).isEqualByComparingTo("3650");
            assertThat(history.history().points()).hasSize(1);
        }
        try (ReportingClock.Scope ignored = at("2024-02-28T23:00:00Z")) {
            assertThat(car.getTotalValue()).isEqualByComparingTo("3648.006553795740032769");
            assertThat(car.getCurrentPrice()).isEqualByComparingTo("1824.003276897870016385");
            assertThat(history.history().points().getLast().value())
                    .isEqualByComparingTo(car.getTotalValue());
            assertThat(history.history().entries()).hasSize(1);
        }
        try (ReportingClock.Scope ignored = at("2024-03-01T23:10:00Z")) {
            assertThat(car.getTotalValue()).isEqualByComparingTo("3644.026186579378068740");
            car.setValuationMode(AssetValuationMode.MANUAL);
            car.updateTotalValue(new BigDecimal("3000"));
        }
        try (ReportingClock.Scope ignored = at("2025-03-01T23:10:00Z")) {
            assertThat(car.getTotalValue()).isEqualByComparingTo("3000");
        }
    }

    @Test
    void conditionAffectsThePaceOfWearWithoutACliffOrFixedFloor() {
        Asset car = car();
        car.setCondition(AssetCondition.POOR);
        car.setAutomaticIncrease(new BigDecimal("100"));
        try (ReportingClock.Scope ignored = at("2024-02-28T12:00:00Z")) {
            assertThat(car.getTotalValue()).isEqualByComparingTo("3750");
        }
        try (ReportingClock.Scope ignored = at("2024-02-29T12:00:00Z")) {
            assertThat(car.getTotalValue())
                    .isBetween(new BigDecimal("3747"), new BigDecimal("3748"));
        }
        try (ReportingClock.Scope ignored = at("2050-02-28T12:00:00Z")) {
            assertThat(car.getDepreciatedValue()).isEqualByComparingTo("588.709677419354838710");
            assertThat(car.getTotalValue()).isEqualByComparingTo("586.666666666666666667");
        }
    }

    @Test
    void vehicleStartsAtAnAppraisalWithoutResettingItsAge() {
        LocalDate acquired = LocalDate.of(2018, 1, 20);
        LocalDate date = LocalDate.of(2026, 12, 25);
        BigDecimal price = new BigDecimal("26000");
        PhysicalDepreciation car = PhysicalDepreciation.forType(AssetType.VEHICLE, null, null);
        assertThat(car.estimate(price, acquired, date, AssetCondition.EXCELLENT))
                .isEqualByComparingTo("9627.071155982802763152");
        assertThat(
                        car.estimateFrom(
                                new BigDecimal("15000"),
                                acquired,
                                date.minusDays(1),
                                date,
                                AssetCondition.EXCELLENT))
                .isEqualByComparingTo("14997.101589295203130284");
        assertThat(
                        car.estimateFrom(
                                new BigDecimal("15000"),
                                acquired,
                                LocalDate.of(2025, 1, 24),
                                date,
                                AssetCondition.EXCELLENT))
                .isEqualByComparingTo("12971.112506642191198493");
        for (AssetType type : List.of(AssetType.COLLECTIBLE, AssetType.JEWELRY)) {
            assertThat(
                            PhysicalDepreciation.forType(type, null, null)
                                    .estimate(price, acquired, date, AssetCondition.FAIR))
                    .isEqualByComparingTo(price);
        }
    }

    @Test
    void previouslyRecordedRateAndResidualSchedulesStillUseTheSavedCalculation() {
        BigDecimal basis = new BigDecimal("26000");
        LocalDate acquired = LocalDate.of(2018, 1, 20);
        LocalDate date = LocalDate.of(2026, 12, 24);
        PhysicalDepreciation vehicle = PhysicalDepreciation.legacy(AssetType.VEHICLE, null, null);
        assertThat(vehicle.estimate(basis, acquired, acquired.plusYears(1), null))
                .isEqualByComparingTo("22880");
        assertThat(vehicle.estimate(basis, acquired, acquired.plusYears(2), null))
                .isEqualByComparingTo("20134.4");
        assertThat(vehicle.estimate(basis, acquired, date, AssetCondition.EXCELLENT))
                .isEqualByComparingTo("8727.011585539272436918");
        PhysicalDepreciation custom =
                PhysicalDepreciation.legacy(
                        AssetType.VEHICLE, new BigDecimal("6"), new BigDecimal("30"));
        assertThat(custom.estimate(basis, acquired, date, null))
                .isEqualByComparingTo("14968.207443399788706718");
        assertThat(custom.estimate(basis, acquired, acquired.plusYears(1), AssetCondition.NEW))
                .isEqualByComparingTo(basis);
        assertThat(custom.estimate(basis, acquired, acquired.plusYears(50), AssetCondition.POOR))
                .isEqualByComparingTo("7800");
    }

    @Test
    void leapDayAnniversariesAndFractionalPercentages() {
        LocalDate leap = LocalDate.of(2020, 2, 29);
        PhysicalDepreciation model =
                PhysicalDepreciation.legacy(
                        AssetType.VEHICLE, new BigDecimal("12.50"), BigDecimal.ZERO);
        BigDecimal amount = new BigDecimal("4096");
        assertThat(model.estimate(amount, leap, leap.minusDays(1), null)).isNull();
        assertThat(model.estimate(amount, leap, LocalDate.of(2021, 2, 28), null))
                .isEqualByComparingTo("3584");
        assertThat(model.estimate(amount, leap, LocalDate.of(2024, 2, 29), null))
                .isEqualByComparingTo("2401");
        assertThat(model.estimate(amount, leap, LocalDate.of(2024, 2, 28), null))
                .isGreaterThan(new BigDecimal("2401"));
    }
}
