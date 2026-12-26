package org.openfinance.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.entity.AssetType;
import org.springframework.format.annotation.DateTimeFormat;

/**
 * Data Transfer Object for asset search criteria.
 *
 * <p>This DTO is used to build dynamic queries for searching assets. All fields are optional - if a
 * field is null, it won't be included in the search filter. Multiple criteria can be combined (AND
 * logic).
 *
 * <p><strong>Supported Search Filters:</strong>
 *
 * <ul>
 *   <li><strong>keyword</strong> - Search name, symbol, notes, brand, model and serial number
 *   <li><strong>type</strong> - Filter by asset type (STOCK, ETF, CRYPTO, etc.)
 *   <li><strong>accountId</strong> - Filter by account ID
 *   <li><strong>currency</strong> - Filter by currency code (USD, EUR, etc.)
 *   <li><strong>symbol</strong> - Filter by ticker symbol (case-insensitive, partial match)
 *   <li><strong>purchaseDateFrom</strong> - Filter by purchase date >= this date
 *   <li><strong>purchaseDateTo</strong> - Filter by purchase date <= this date
 *   <li><strong>valueMin</strong> - Filter assets with total value >= this value
 *   <li><strong>valueMax</strong> - Filter assets with total value <= this value
 * </ul>
 *
 * @see org.openfinance.entity.Asset
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AssetSearchCriteria {

    /**
     * Keyword to search in decrypted asset name, symbol, notes, brand, model and serial number
     * (case-insensitive substring match).
     *
     * <p>Example: "apple" will match "Apple Inc.", "Apple Watch", etc.
     */
    private String keyword;

    /**
     * When true, {@link #keyword} is treated as a case-insensitive regular expression instead of a
     * plain substring. Invalid patterns simply match nothing.
     */
    @Builder.Default private boolean keywordRegex = false;

    /**
     * Filter by asset type.
     *
     * <p>If null, includes all asset types.
     */
    private AssetType type;

    /** Optional workspace group, applied before sorting and pagination. */
    private AssetGroup group;

    /** Derived ownership state, evaluated after decryption and before pagination. */
    private AssetOwnershipStatus ownershipStatus;

    /**
     * Filter by account ID.
     *
     * <p>If null, includes assets from all accounts.
     */
    private Long accountId;

    /**
     * Filter by currency code.
     *
     * <p>If null, includes assets in all currencies.
     *
     * <p>Example: "USD", "EUR", "GBP"
     */
    private String currency;

    /**
     * Filter by ticker symbol (case-insensitive).
     *
     * <p>Uses LIKE query with wildcards: %symbol%
     *
     * <p>Example: "aap" will match "AAPL", "AAP"
     */
    private String symbol;

    /**
     * Filter assets purchased on or after this date.
     *
     * <p>If null, no lower date bound.
     */
    @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
    private LocalDate purchaseDateFrom;

    /**
     * Filter assets purchased on or before this date.
     *
     * <p>If null, no upper date bound.
     */
    @DateTimeFormat(iso = DateTimeFormat.ISO.DATE)
    private LocalDate purchaseDateTo;

    /**
     * Filter assets with total value (quantity * currentPrice) greater than or equal to this value.
     *
     * <p>If null, no lower value bound.
     */
    private BigDecimal valueMin;

    /**
     * Filter assets with total value (quantity * currentPrice) less than or equal to this value.
     *
     * <p>If null, no upper value bound.
     */
    private BigDecimal valueMax;

    /** Exact amount in the selected comparison currency (numeric equality, no rounding). */
    private BigDecimal valueExact;

    @Builder.Default private AmountCurrencyMode amountCurrencyMode = AmountCurrencyMode.BASE;

    /**
     * Checks if any search criteria is provided.
     *
     * @return true if at least one filter is set, false if all fields are null
     */
    public boolean hasAnyCriteria() {
        return keyword != null
                || group != null
                || ownershipStatus != null
                || type != null
                || accountId != null
                || currency != null
                || symbol != null
                || purchaseDateFrom != null
                || purchaseDateTo != null
                || valueMin != null
                || valueMax != null
                || valueExact != null;
    }
}
