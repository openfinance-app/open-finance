package org.openfinance.entity;

import jakarta.persistence.*;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import lombok.*;
import org.hibernate.annotations.CreationTimestamp;
import org.hibernate.annotations.UpdateTimestamp;
import org.openfinance.converter.EncryptedBigDecimalConverter;
import org.openfinance.converter.EncryptedStringConverter;
import org.openfinance.converter.ExactDecimalConverter;
import org.openfinance.util.PhysicalDepreciation;
import org.openfinance.util.ReportingClock;

/**
 * Entity representing a financial asset (stock, ETF, crypto, etc.) in the Open-Finance system.
 *
 * <p>Assets represent investment holdings that can appreciate or depreciate over time. Each asset
 * belongs to a user and optionally to an account (e.g., brokerage account).
 *
 * <p>Requirement REQ-2.6: Asset Management - Users can track various types of financial assets
 * including stocks, ETFs, mutual funds, bonds, cryptocurrencies, commodities, and real estate.
 *
 * <p><strong>Security Note:</strong> The {@code name} and {@code notes} fields will be encrypted by
 * the AssetService before persisting to the database to protect sensitive financial information.
 */
@Entity
@Table(
        name = "assets",
        indexes = {
            @Index(name = "idx_asset_user_id", columnList = "user_id"),
            @Index(name = "idx_asset_account_id", columnList = "account_id"),
            @Index(name = "idx_asset_type", columnList = "asset_type"),
            @Index(name = "idx_asset_symbol", columnList = "symbol")
        })
@Getter
@Setter
@Builder
@NoArgsConstructor(access = AccessLevel.PROTECTED)
@AllArgsConstructor
@ToString(onlyExplicitlyIncluded = true)
@EqualsAndHashCode(onlyExplicitlyIncluded = true)
public class Asset {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    @ToString.Include
    @EqualsAndHashCode.Include
    private Long id;

    /** Hide this entry from the active list without changing ownership or debt. */
    @Column(name = "archived_on")
    private LocalDate archivedOn;

    /** The user who owns this asset. Requirement REQ-2.6.1: Each asset belongs to a single user */
    @NotNull(message = "{asset.userId.notnull}")
    @Column(name = "user_id", nullable = false)
    @ToString.Include
    private Long userId;

    /** Relationship to the User entity. Lazy-loaded to optimize performance. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "user_id", insertable = false, updatable = false)
    private User user;

    /**
     * Optional account this asset belongs to (e.g., brokerage account). Requirement REQ-2.6.2:
     * Assets can be linked to accounts
     */
    @Column(name = "account_id")
    private Long accountId;

    /** Stable importer identity, scoped to this user's account. */
    @Column(name = "import_source", length = 100)
    private String importSource;

    @Column(name = "import_opening_quantity", length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    private BigDecimal importOpeningQuantity;

    @Column(name = "import_opening_cost", length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    private BigDecimal importOpeningCost;

    /** Relationship to the Account entity. Lazy-loaded to optimize performance. */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "account_id", insertable = false, updatable = false)
    private Account account;

    /**
     * Name of the asset (e.g., "Apple Inc.", "Bitcoin", "S&P 500 ETF").
     *
     * <p><strong>Encrypted Field:</strong> This field is stored encrypted in the database. The
     * AssetService handles encryption/decryption transparently. Requirement REQ-2.6.2: Asset must
     * have a descriptive name
     */
    @NotNull(message = "{asset.name.notnull}")
    @Size(min = 1, max = 500, message = "{asset.name.size}")
    @Column(name = "name", nullable = false, length = 500) // Extra length for encrypted data
    @Convert(converter = EncryptedStringConverter.class)
    private String name;

    /**
     * Type of asset (STOCK, ETF, MUTUAL_FUND, BOND, CRYPTO, COMMODITY, REAL_ESTATE, OTHER).
     * Requirement REQ-2.6: Asset type categorization
     */
    @NotNull(message = "{asset.type.notnull}")
    @Enumerated(EnumType.STRING)
    @Column(name = "asset_type", nullable = false, length = 20)
    @ToString.Include
    private AssetType type;

    @Enumerated(EnumType.STRING)
    @Column(name = "acquisition_type", nullable = false)
    @lombok.Builder.Default
    private AcquisitionType acquisitionType = AcquisitionType.PURCHASE;

    /** Total value when received as a gift; separate from the actual acquisition cost. */
    @DecimalMin(value = "0.00", message = "{asset.receivedValue.min}")
    @Column(name = "received_value", length = 512)
    @Convert(converter = org.openfinance.converter.EncryptedBigDecimalConverter.class)
    private BigDecimal receivedValue;

    /** A sale closes ownership without destroying the original quantity, cost or history. */
    @Column(name = "sold_date")
    private LocalDate soldDate;

    @Column(name = "sale_transaction_id")
    private Long saleTransactionId;

    /**
     * Ticker symbol or identifier (e.g., "AAPL", "BTC-USD", "SPY"). Used for fetching market data
     * and price updates.
     *
     * <p>Requirement REQ-2.6.4: Symbol for market data integration
     */
    @Size(max = 20, message = "{asset.symbol.size}")
    @Column(name = "symbol", length = 20)
    @ToString.Include
    private String symbol;

    /**
     * Quantity or number of units owned.
     *
     * <p>Examples:
     *
     * <ul>
     *   <li>100 shares of AAPL
     *   <li>0.5 Bitcoin
     *   <li>250 units of mutual fund
     * </ul>
     *
     * <p>Stored with precision 19, scale 8 to handle fractional assets (e.g., cryptocurrencies).
     * Requirement REQ-2.6.2: Track quantity of assets
     */
    @NotNull(message = "{asset.quantity.notnull}")
    @DecimalMin(value = "0", message = "{asset.quantity.decimalMin}")
    @Column(name = "quantity", nullable = false, length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    private BigDecimal quantity;

    /**
     * Purchase price per unit in the specified currency. Requirement REQ-2.6.2: Track purchase
     * price for gain/loss calculation
     */
    @NotNull(message = "{asset.purchasePrice.notnull}")
    @DecimalMin(value = "0.00", message = "{asset.purchasePrice.decimalMin}")
    @Column(name = "purchase_price", nullable = false, length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    private BigDecimal purchasePrice;

    /**
     * Current market price per unit in the specified currency. Updated by market data integration
     * or manually by user.
     *
     * <p>Stored with precision 19, scale 8 (matching {@link #quantity}) so sub-cent crypto prices
     * (e.g. tokens priced well below 0.0001) are not truncated.
     *
     * <p>Requirement REQ-2.6.4: Track current price for portfolio valuation
     */
    @NotNull(message = "{asset.currentPrice.notnull}")
    @DecimalMin(value = "0.00", message = "{asset.currentPrice.decimalMin}")
    @Column(name = "current_price", nullable = false, length = 512)
    @Convert(converter = ExactDecimalConverter.class)
    private BigDecimal currentPrice;

    /**
     * Exact remainder after distributing a total valuation over units at the stored price scale.
     */
    @Column(name = "valuation_remainder", length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    private BigDecimal valuationRemainder;

    /** Time of the latest independent physical-asset valuation; improvements do not reset it. */
    @Column(name = "valuation_recorded_at")
    private LocalDateTime valuationRecordedAt;

    @Builder.Default
    @Enumerated(EnumType.STRING)
    @Column(name = "valuation_mode", nullable = false, length = 16)
    private AssetValuationMode valuationMode = AssetValuationMode.MANUAL;

    @Column(name = "valuation_effective_date", length = 10)
    private LocalDate valuationEffectiveDate;

    /** Only explicit value changes, independent of the amount spent on improvements. */
    @Convert(converter = EncryptedBigDecimalConverter.class)
    @Column(name = "automatic_increase", length = 512)
    private BigDecimal automaticIncrease;

    @Column(name = "depreciation_rate", precision = 5, scale = 2)
    private BigDecimal depreciationRate;

    @Column(name = "residual_percent", precision = 5, scale = 2)
    private BigDecimal residualPercent;

    /** Projected opening value of the current automatic period, before subsequent improvements. */
    @Column(name = "depreciation_basis", length = 512)
    @Convert(converter = EncryptedBigDecimalConverter.class)
    private BigDecimal depreciationBasis;

    /** Loaded from the active expense ledger when computing portfolio cost and return. */
    @Transient private BigDecimal capitalizedCost;

    /** Gift contribution still represented by the remaining transaction-led holding. */
    @Transient private BigDecimal remainingReceivedValue;

    public void updateTotalValue(BigDecimal total) {
        currentPrice = total.divide(quantity, 8, java.math.RoundingMode.HALF_UP);
        valuationRemainder = total.subtract(quantity.multiply(currentPrice));
    }

    /**
     * Currency code in ISO 4217 format (e.g., USD, EUR, GBP). Requirement REQ-2.8: Multi-currency
     * support for assets
     */
    @NotNull(message = "{asset.currency.notnull}")
    @Size(min = 3, max = 10, message = "{asset.currency.size}")
    @Column(name = "currency", nullable = false, length = 10)
    private String currency;

    /** FK to the currencies table for referential integrity. */
    @Column(name = "currency_id")
    private Long currencyId;

    /** Reference to the currency entity (lazy-loaded). */
    @ManyToOne(fetch = FetchType.LAZY)
    @JoinColumn(name = "currency_id", insertable = false, updatable = false)
    private Currency currencyEntity;

    /**
     * Date when the asset was purchased. Used for calculating holding period and tax implications.
     *
     * <p>Requirement REQ-2.6.2: Track purchase date
     */
    @NotNull(message = "{asset.purchaseDate.notnull}")
    @Column(name = "purchase_date", nullable = false)
    private LocalDate purchaseDate;

    /**
     * Optional notes about the asset (e.g., investment thesis, broker info).
     *
     * <p><strong>Encrypted Field:</strong> This field is stored encrypted in the database. The
     * AssetService handles encryption/decryption transparently.
     */
    @Column(name = "notes", columnDefinition = "TEXT")
    @Convert(converter = EncryptedStringConverter.class)
    private String notes;

    // ===== Physical Asset Fields (for VEHICLE, JEWELRY, COLLECTIBLE, ELECTRONICS,
    // FURNITURE) =====

    /**
     * Serial number or identification number for physical assets. Examples: VIN for vehicles,
     * serial number for electronics, certificate number for jewelry.
     *
     * <p><strong>Encrypted Field:</strong> This field is stored encrypted in the database.
     *
     * <p>Requirement REQ-2.6: Track physical asset identification
     */
    @Size(max = 500, message = "{asset.serialNumber.size}")
    @Column(name = "serial_number", length = 500)
    @Convert(converter = EncryptedStringConverter.class)
    private String serialNumber;

    /**
     * Brand or manufacturer name for physical assets. Examples: Tesla, Apple, Rolex, IKEA.
     *
     * <p><strong>Encrypted Field:</strong> This field is stored encrypted in the database.
     */
    @Size(max = 500, message = "{asset.brand.size}")
    @Column(name = "brand", length = 500)
    @Convert(converter = EncryptedStringConverter.class)
    private String brand;

    /**
     * Model name or number for physical assets. Examples: Model 3, iPhone 15 Pro, Submariner, MALM.
     *
     * <p><strong>Encrypted Field:</strong> This field is stored encrypted in the database.
     */
    @Size(max = 500, message = "{asset.model.size}")
    @Column(name = "model", length = 500)
    @Convert(converter = EncryptedStringConverter.class)
    private String model;

    /**
     * Physical condition of the asset. Used for depreciation calculation and value assessment.
     *
     * <p>Valid values: NEW, EXCELLENT, GOOD, FAIR, POOR
     */
    @Enumerated(EnumType.STRING)
    @Column(name = "condition", length = 20)
    private AssetCondition condition;

    /**
     * Warranty expiration date for physical assets. Used to track coverage and factor into resale
     * value.
     */
    @Column(name = "warranty_expiration")
    private LocalDate warrantyExpiration;

    /**
     * Expected useful life in years for planning. It does not set the valuation schedule.
     *
     * <p>Typical values:
     *
     * <ul>
     *   <li>Vehicles: 10-15 years
     *   <li>Electronics: 3-5 years
     *   <li>Furniture: 7-10 years
     *   <li>Jewelry/Collectibles: N/A (may appreciate)
     * </ul>
     */
    @Column(name = "useful_life_years")
    private Integer usefulLifeYears;

    /**
     * Path to photo or image file for the asset. Stored as relative path to the uploads directory.
     *
     * <p>Examples: assets/photos/IMG_1234.jpg, assets/photos/vehicle_vin12345.png
     */
    @Size(max = 500, message = "{asset.photoPath.size}")
    @Column(name = "photo_path", length = 500)
    private String photoPath;

    // ===== End Physical Asset Fields =====

    /**
     * Timestamp when the current price was last updated. Set when market data is refreshed.
     *
     * <p>Requirement REQ-2.6.5: Track when prices were last updated
     */
    @Column(name = "last_updated")
    private LocalDateTime lastUpdated;

    /**
     * Timestamp when the asset record was created. Automatically set by Hibernate on first insert.
     */
    @CreationTimestamp
    @Column(name = "created_at", nullable = false, updatable = false)
    private LocalDateTime createdAt;

    /**
     * Timestamp when the asset record was last modified. Automatically updated by Hibernate on any
     * modification.
     */
    @UpdateTimestamp
    @Column(name = "updated_at")
    private LocalDateTime updatedAt;

    /** Automatic values follow the user's reporting date without a scheduled database write. */
    public BigDecimal getCurrentPrice() {
        if (!usesAutomaticValuation()) return currentPrice;
        return getTotalValue().divide(quantity, 18, RoundingMode.HALF_UP).stripTrailingZeros();
    }

    public boolean usesAutomaticValuation() {
        return isPhysical() && valuationMode == AssetValuationMode.AUTOMATIC;
    }

    public BigDecimal getTotalValue() {
        if (usesAutomaticValuation()) {
            // A change of reporting timezone can briefly put an acquisition in tomorrow's date.
            if (ReportingClock.today().isBefore(purchaseDate)) return BigDecimal.ZERO;
            return getConditionAdjustedValue()
                    .add(automaticIncrease == null ? BigDecimal.ZERO : automaticIncrease);
        }
        return quantity.multiply(currentPrice)
                .add(valuationRemainder == null ? BigDecimal.ZERO : valuationRemainder);
    }

    /**
     * Calculates the total cost basis (quantity * purchasePrice).
     *
     * @return total purchase cost
     */
    public BigDecimal getTotalCost() {
        return quantity.multiply(purchasePrice)
                .add(capitalizedCost == null ? BigDecimal.ZERO : capitalizedCost);
    }

    /** Purchase costs plus the gift contribution; unknown for plans and unvalued gifts. */
    public BigDecimal getPerformanceBasis() {
        if (acquisitionType == AcquisitionType.PLANNED) return null;
        if (acquisitionType != AcquisitionType.GIFT) return getTotalCost();
        if (receivedValue == null) return null;
        BigDecimal contribution =
                remainingReceivedValue == null ? receivedValue : remainingReceivedValue;
        return contribution.add(getTotalCost());
    }

    /** Current value less the performance basis, excluding contributions from gains. */
    public BigDecimal getUnrealizedGain() {
        BigDecimal basis = getPerformanceBasis();
        return basis == null ? null : getTotalValue().subtract(basis);
    }

    /**
     * Calculates the unrealized gain/loss percentage.
     *
     * @return percentage gain/loss (0.15 = 15% gain, -0.10 = 10% loss)
     */
    public BigDecimal getGainPercentage() {
        BigDecimal basis = getPerformanceBasis();
        if (basis == null || basis.signum() == 0) return null;
        return getUnrealizedGain().divide(basis, 4, java.math.RoundingMode.HALF_UP);
    }

    /** Acquisition value excluding later expenses, whose market effect is separately chosen. */
    public BigDecimal acquisitionBasis() {
        if (acquisitionType == AcquisitionType.PLANNED || purchasePrice == null || quantity == null)
            return null;
        BigDecimal cost = quantity.multiply(purchasePrice);
        if (acquisitionType != AcquisitionType.GIFT) return cost;
        return receivedValue == null ? null : cost.add(receivedValue);
    }

    /** A change of decimal padding alone does not affect a gift's value. */
    public boolean sameReceivedValue(BigDecimal previous) {
        return receivedValue == null
                ? previous == null
                : previous != null && receivedValue.compareTo(previous) == 0;
    }

    public PhysicalDepreciation depreciation() {
        // V133/V134 automatic assets without an override used the original type defaults.
        if (usesAutomaticValuation()
                && valuationEffectiveDate != null
                && depreciationBasis == null
                && depreciationRate == null
                && residualPercent == null) return PhysicalDepreciation.legacy(type, null, null);
        return PhysicalDepreciation.forType(type, depreciationRate, residualPercent);
    }

    public BigDecimal automaticBasis() {
        return usesAutomaticValuation() && depreciationBasis != null
                ? depreciationBasis
                : acquisitionBasis();
    }

    public BigDecimal getDepreciatedValue() {
        return estimate(null);
    }

    public BigDecimal getConditionAdjustedValue() {
        return estimate(condition);
    }

    private BigDecimal estimate(AssetCondition adjustment) {
        if (!isPhysical()) return null;
        LocalDate today = ReportingClock.today();
        LocalDate date = soldDate != null && soldDate.isBefore(today) ? soldDate : today;
        return depreciation()
                .estimateFrom(
                        automaticBasis(),
                        purchaseDate,
                        usesAutomaticValuation() ? valuationEffectiveDate : purchaseDate,
                        date,
                        adjustment);
    }

    /**
     * Checks if this asset is a physical asset (not financial).
     *
     * @return true if the asset type is physical, false otherwise
     */
    public boolean isPhysical() {
        return type != null && type.isPhysical();
    }

    /**
     * Checks if the warranty is still valid.
     *
     * @return true if warranty expiration date is in the future, false otherwise
     */
    public boolean isWarrantyValid() {
        return warrantyExpiration != null && warrantyExpiration.isAfter(ReportingClock.today());
    }
}
