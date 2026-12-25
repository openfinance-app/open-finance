package org.openfinance.dto;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.entity.AssetCondition;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.AssetValuationMode;
import org.openfinance.util.ReportingClock;
import org.openfinance.validation.ValidCurrency;

/**
 * Data Transfer Object for creating or updating an asset.
 *
 * <p>This DTO is used for both POST (create) and PUT (update) operations. Validation annotations
 * ensure data integrity before processing.
 *
 * <p>Requirement REQ-2.6: Asset creation and management
 *
 * <p>Requirement REQ-2.6.2: Asset tracking with name, type, quantity, and prices
 *
 * @see org.openfinance.entity.Asset
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AssetRequest {
    private org.openfinance.entity.AcquisitionType acquisitionType;

    @DecimalMin(value = "0.00", message = "{asset.receivedValue.min}")
    private BigDecimal receivedValue;

    @com.fasterxml.jackson.annotation.JsonIgnore private boolean receivedValuePresent;

    @com.fasterxml.jackson.annotation.JsonSetter("receivedValue")
    public void setReceivedValue(BigDecimal receivedValue) {
        this.receivedValue = receivedValue;
        this.receivedValuePresent = true;
    }

    /**
     * Optional account ID this asset belongs to (e.g., brokerage account).
     *
     * <p>If null, the asset is tracked independently without account association.
     *
     * <p>Requirement REQ-2.6.2: Assets can be linked to accounts
     */
    private Long accountId;

    @com.fasterxml.jackson.annotation.JsonIgnore private boolean accountIdPresent;

    @com.fasterxml.jackson.annotation.JsonSetter("accountId")
    public void setAccountId(Long accountId) {
        this.accountId = accountId;
        this.accountIdPresent = true;
    }

    /**
     * Name of the asset (e.g., "Apple Inc.", "Bitcoin", "S&P 500 ETF").
     *
     * <p>This field will be encrypted before storing in the database.
     *
     * <p>Requirement REQ-2.6.2: Asset must have a descriptive name
     */
    @NotBlank(message = "{asset.name.required}")
    @Size(min = 1, max = 255, message = "{asset.name.between}")
    private String name;

    /**
     * Type of asset (STOCK, ETF, MUTUAL_FUND, BOND, CRYPTO, COMMODITY, REAL_ESTATE, OTHER).
     *
     * <p>Requirement REQ-2.6: Asset type categorization
     */
    @NotNull(message = "{asset.type.required}")
    private AssetType type;

    /**
     * Ticker symbol or identifier (e.g., "AAPL", "BTC-USD", "SPY").
     *
     * <p>Optional field. Used for fetching market data and price updates. Required for assets that
     * support real-time pricing (STOCK, ETF, CRYPTO).
     *
     * <p>Requirement REQ-2.6.4: Symbol for market data integration
     */
    @Size(max = 20, message = "{asset.symbol.max}")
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
     * <p>Requirement REQ-2.6.2: Track quantity of assets
     */
    @NotNull(message = "{asset.quantity.required}")
    @DecimalMin(value = "0", message = "{asset.quantity.min}")
    @Digits(integer = 26, fraction = 18, message = "{asset.quantity.digits}")
    private BigDecimal quantity;

    /**
     * Purchase price per unit in the specified currency.
     *
     * <p>Requirement REQ-2.6.2: Track purchase price for gain/loss calculation
     */
    @NotNull(message = "{asset.purchase.price.required}")
    @DecimalMin(value = "0.00", message = "{asset.purchase.price.min}")
    @Digits(integer = 26, fraction = 18, message = "{asset.purchase.price.digits}")
    private BigDecimal purchasePrice;

    /**
     * Current market price per unit in the specified currency.
     *
     * <p>Owned physical items can omit both price and mode. They open at acquisition value and keep
     * their dated valuations on subsequent detail edits.
     *
     * <p>Requirement REQ-2.6.4: Track current price for portfolio valuation
     */
    @DecimalMin(value = "0.00", message = "{asset.current.price.min}")
    @Digits(integer = 26, fraction = 18, message = "{asset.current.price.digits}")
    private BigDecimal currentPrice;

    /** A supplied price (including zero) or a method requests an explicit valuation. */
    public boolean hasValuation() {
        return currentPrice != null || valuationMode != null;
    }

    /**
     * Currency code in ISO 4217 format (e.g., "USD", "EUR", "GBP").
     *
     * <p>Requirement REQ-2.8: Multi-currency support for assets
     */
    @NotBlank(message = "{account.currency.required}")
    @ValidCurrency
    private String currency;

    /**
     * Date when the asset was purchased.
     *
     * <p>Used for calculating holding period and tax implications.
     *
     * <p>Requirement REQ-2.6.2: Track purchase date
     */
    @NotNull(message = "{asset.purchase.date.required}")
    private LocalDate purchaseDate;

    /**
     * Optional notes about the asset (e.g., investment thesis, broker info).
     *
     * <p>This field will be encrypted before storing in the database.
     */
    @Size(max = 1000, message = "{asset.notes.max}")
    private String notes;

    // ===== Physical Asset Fields (for VEHICLE, JEWELRY, COLLECTIBLE, ELECTRONICS,
    // FURNITURE) =====

    /**
     * Serial number or identification number for physical assets.
     *
     * <p>Examples: VIN for vehicles, serial number for electronics, certificate number for jewelry.
     *
     * <p>This field will be encrypted before storing in the database.
     *
     * <p>Optional field, only relevant for physical asset types.
     */
    @Size(max = 255, message = "{asset.serial.max}")
    private String serialNumber;

    /**
     * Brand or manufacturer name for physical assets.
     *
     * <p>Examples: Tesla, Apple, Rolex, IKEA.
     *
     * <p>This field will be encrypted before storing in the database.
     *
     * <p>Optional field, only relevant for physical asset types.
     */
    @Size(max = 255, message = "{asset.brand.max}")
    private String brand;

    /**
     * Model name or number for physical assets.
     *
     * <p>Examples: Model 3, iPhone 15 Pro, Submariner, MALM.
     *
     * <p>This field will be encrypted before storing in the database.
     *
     * <p>Optional field, only relevant for physical asset types.
     */
    @Size(max = 255, message = "{asset.model.max}")
    private String model;

    /**
     * Physical condition of the asset.
     *
     * <p>Valid values: NEW, EXCELLENT, GOOD, FAIR, POOR
     *
     * <p>Used for depreciation calculation and value assessment.
     *
     * <p>Optional field, only relevant for physical asset types.
     */
    private AssetCondition condition;

    @com.fasterxml.jackson.annotation.JsonIgnore private boolean conditionPresent;

    @com.fasterxml.jackson.annotation.JsonSetter("condition")
    public void setCondition(AssetCondition condition) {
        this.condition = condition;
        this.conditionPresent = true;
    }

    public boolean isConditionPresent() {
        return conditionPresent || condition != null;
    }

    /**
     * Warranty expiration date for physical assets.
     *
     * <p>Used to track coverage and factor into resale value.
     *
     * <p>Optional field, only relevant for physical asset types.
     */
    private LocalDate warrantyExpiration;

    @com.fasterxml.jackson.annotation.JsonIgnore private boolean warrantyExpirationPresent;

    @com.fasterxml.jackson.annotation.JsonSetter("warrantyExpiration")
    public void setWarrantyExpiration(LocalDate warrantyExpiration) {
        this.warrantyExpiration = warrantyExpiration;
        this.warrantyExpirationPresent = true;
    }

    public boolean isWarrantyExpirationPresent() {
        return warrantyExpirationPresent || warrantyExpiration != null;
    }

    /**
     * Expected useful life in years for planning.
     *
     * <p>Typical values:
     *
     * <ul>
     *   <li>Vehicles: 10-15 years
     *   <li>Electronics: 3-5 years
     *   <li>Furniture: 7-10 years
     *   <li>Jewelry/Collectibles: N/A (may appreciate)
     * </ul>
     *
     * <p>Optional field, only relevant for physical asset types that depreciate.
     */
    @Min(value = 1, message = "{asset.useful.life.min}")
    @Max(value = 50, message = "{asset.useful.life.max}")
    private Integer usefulLifeYears;

    private AssetValuationMode valuationMode;

    @DecimalMin("0.01")
    @DecimalMax("100")
    @Digits(integer = 3, fraction = 2)
    private BigDecimal depreciationRate;

    @DecimalMin("0")
    @DecimalMax("100")
    @Digits(integer = 3, fraction = 2)
    private BigDecimal residualPercent;

    @com.fasterxml.jackson.annotation.JsonIgnore private boolean usefulLifeYearsPresent;

    @com.fasterxml.jackson.annotation.JsonSetter("usefulLifeYears")
    public void setUsefulLifeYears(Integer usefulLifeYears) {
        this.usefulLifeYears = usefulLifeYears;
        this.usefulLifeYearsPresent = true;
    }

    public boolean isUsefulLifeYearsPresent() {
        return usefulLifeYearsPresent || usefulLifeYears != null;
    }

    /**
     * Path to photo or image file for the asset.
     *
     * <p>Stored as relative path to the uploads directory.
     *
     * <p>Examples: assets/photos/IMG_1234.jpg, assets/photos/vehicle_vin12345.png
     *
     * <p>Optional field, can be used for any asset type but especially useful for physical assets.
     */
    @Size(max = 500, message = "{asset.photo.max}")
    private String photoPath;

    /** Quotes, plans and explicitly manual valuations require a unit price. */
    @com.fasterxml.jackson.annotation.JsonIgnore
    @AssertTrue(message = "{asset.current.price.required}")
    public boolean isPriceOrValuationValid() {
        return currentPrice != null
                || (type != null
                        && type.isPhysical()
                        && acquisitionType != org.openfinance.entity.AcquisitionType.PLANNED
                        && valuationMode != AssetValuationMode.MANUAL);
    }

    @AssertTrue(message = "{asset.physical.quantity.min}")
    public boolean isPhysicalQuantityValid() {
        // Physical improvements distribute value over owned units and require a positive quantity.
        return type == null
                || !type.isPhysical()
                || quantity == null
                || quantity.compareTo(new BigDecimal("0.00000001")) >= 0;
    }

    @AssertTrue(message = "{asset.planned.value.zero}")
    public boolean isPlannedValueValid() {
        return acquisitionType != org.openfinance.entity.AcquisitionType.PLANNED
                || currentPrice == null
                || currentPrice.signum() == 0;
    }

    @AssertTrue(message = "{asset.purchase.date.future}")
    public boolean isAcquisitionDateValid() {
        return purchaseDate == null
                || acquisitionType == org.openfinance.entity.AcquisitionType.PLANNED
                || !purchaseDate.isAfter(ReportingClock.today());
    }
}
