package org.openfinance.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import org.openfinance.converter.EncryptedBigDecimalConverter;

/** A dated estimate or switch of valuation method. Later IDs win on the same day. */
@Entity
@Table(name = "physical_asset_valuations")
@Getter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PhysicalAssetValuation {
    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    @Column(name = "asset_id", nullable = false)
    private Long assetId;

    @Column(name = "effective_date", nullable = false, length = 10)
    private LocalDate effectiveDate;

    @Column(name = "created_at", nullable = false, length = 40)
    private LocalDateTime createdAt;

    @Enumerated(EnumType.STRING)
    @Column(name = "valuation_mode", nullable = false, length = 16)
    private AssetValuationMode valuationMode;

    /** Manual total or original acquisition basis if there is no earlier appraisal. */
    @Convert(converter = EncryptedBigDecimalConverter.class)
    @Column(name = "recorded_value", nullable = false, length = 512)
    private BigDecimal recordedValue;

    @Column(name = "depreciation_rate", precision = 5, scale = 2)
    private BigDecimal depreciationRate;

    @Column(name = "residual_percent", precision = 5, scale = 2)
    private BigDecimal residualPercent;

    @Column(name = "useful_life_years")
    private Integer usefulLifeYears;

    @Enumerated(EnumType.STRING)
    @Column(name = "asset_condition", length = 16)
    private AssetCondition condition;
}
