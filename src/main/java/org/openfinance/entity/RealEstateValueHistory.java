package org.openfinance.entity;

import jakarta.persistence.Column;
import jakarta.persistence.Convert;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.FetchType;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.JoinColumn;
import jakarta.persistence.ManyToOne;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;
import java.time.LocalDate;
import java.time.LocalDateTime;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;
import org.openfinance.converter.EncryptedStringConverter;
import org.openfinance.util.HousingPriceIndex;

/** An appraisal, the start of an indexed period, or a signed contribution from a cost movement. */
@Entity
@Table(
        name = "real_estate_value_history",
        indexes = {
            @Index(
                    name = "idx_re_value_history_property_date",
                    columnList = "property_id, effective_date")
        })
@Getter
@Setter
@Builder
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor
public class RealEstateValueHistory {

    /**
     * A manual replacement always severs the link to the original holding, even at the same value.
     */
    public enum HoldingOrigin {
        INDEPENDENT,
        POSITION,
        CONVERSION
    }

    @Builder.Default
    @Enumerated(EnumType.STRING)
    @Column(name = "holding_origin", length = 20)
    private HoldingOrigin holdingOrigin = HoldingOrigin.INDEPENDENT;

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(name = "property_id", nullable = false)
    private Long propertyId;

    @Column(name = "source_tranche_id")
    private Long sourceTrancheId;

    /** An improvement/reversal stores a signed delta rather than an absolute valuation. */
    @Column(name = "is_adjustment", nullable = false)
    private boolean adjustment;

    /** Original posting time, retained by a reversal so it cannot change a later appraisal. */
    @Column(name = "movement_recorded_at")
    private LocalDateTime movementRecordedAt;

    /** Reference to the property entity (lazy-loaded). */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "property_id", insertable = false, updatable = false)
    private RealEstateProperty property;

    @Column(name = "user_id", nullable = false)
    private Long userId;

    /** Date from which this value is considered effective (usually today). */
    @Column(name = "effective_date", nullable = false)
    private LocalDate effectiveDate;

    /** Encrypted property value (AES-256-GCM, same format as RealEstateProperty.currentValue). */
    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "recorded_value", nullable = false, length = 500)
    private String recordedValue;

    /** Includes the selected area, so protect it with the same key as the address. */
    @Convert(converter = EncryptedStringConverter.class)
    @Column(name = "market_index", columnDefinition = "TEXT")
    private String marketIndex;

    // Reuse parsed observations across all dates in a historical net worth calculation.
    @Getter(AccessLevel.NONE)
    @Setter(AccessLevel.NONE)
    private transient HousingPriceIndex parsedIndex;

    public HousingPriceIndex index() {
        if (marketIndex == null) return null;
        if (parsedIndex == null) parsedIndex = HousingPriceIndex.parse(marketIndex);
        return parsedIndex;
    }

    public void setMarketIndex(String value) {
        marketIndex = value;
        parsedIndex = null;
    }

    @Column(name = "currency", nullable = false, length = 10)
    private String currency;

    /** FK to the currencies table for referential integrity. */
    @Column(name = "currency_id")
    private Long currencyId;

    /** Reference to the currency entity (lazy-loaded). */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "currency_id", insertable = false, updatable = false)
    private Currency currencyEntity;

    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    @PrePersist
    void timestamp() {
        // An inline correction retains its original boundary relative to improvements.
        if (createdAt == null) createdAt = LocalDateTime.now();
    }
}
