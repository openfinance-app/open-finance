package org.openfinance.dto;

import java.math.BigDecimal;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.entity.AccountType;

/**
 * Data Transfer Object for account search criteria.
 *
 * <p>This DTO is used to build dynamic queries for searching accounts. All fields are optional - if
 * a field is null, it won't be included in the search filter. Multiple criteria can be combined
 * (AND logic).
 *
 * <p><strong>Supported Search Filters:</strong>
 *
 * <ul>
 *   <li><strong>keyword</strong> - Search name, description, account number and institution
 *   <li><strong>type</strong> - Filter by account type (CHECKING, SAVINGS, LOCKED_SAVINGS,
 *       CREDIT_CARD, etc.)
 *   <li><strong>currency</strong> - Filter by currency code (USD, EUR, etc.)
 *   <li><strong>isActive</strong> - Filter by active status (true=active, false=closed)
 *   <li><strong>balanceMin</strong> - Filter accounts with balance greater than or equal to this
 *       value
 *   <li><strong>balanceMax</strong> - Filter accounts with balance less than or equal to this value
 *   <li><strong>institution</strong> - Filter by institution name (case-insensitive, partial match)
 * </ul>
 *
 * @see org.openfinance.entity.Account
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class AccountSearchCriteria {

    private Long recordId;

    /**
     * Keyword to search in decrypted account name, description, account number and institution
     * (case-insensitive substring match).
     *
     * <p>Example: "chase" will match "Chase Checking", "Chase Savings", etc.
     */
    private String keyword;

    /**
     * When true, {@link #keyword} is treated as a case-insensitive regular expression instead of a
     * plain substring. Invalid patterns simply match nothing.
     */
    @Builder.Default private boolean keywordRegex = false;

    /**
     * Filter by account type.
     *
     * <p>If null, includes all account types.
     */
    private AccountType type;

    /**
     * Filter by currency code.
     *
     * <p>If null, includes accounts in all currencies.
     *
     * <p>Example: "USD", "EUR", "GBP"
     */
    private String currency;

    /**
     * Filter by active status.
     *
     * <ul>
     *   <li>true - only active accounts
     *   <li>false - only closed accounts
     *   <li>null - all accounts (both active and closed)
     * </ul>
     */
    private Boolean isActive;

    /**
     * Filter accounts with balance greater than or equal to this value.
     *
     * <p>If null, no lower balance bound.
     */
    private BigDecimal balanceMin;

    /**
     * Filter accounts with balance less than or equal to this value.
     *
     * <p>If null, no upper balance bound.
     */
    private BigDecimal balanceMax;

    /** Exact amount in the selected comparison currency (numeric equality, no rounding). */
    private BigDecimal balanceExact;

    @Builder.Default private AmountCurrencyMode amountCurrencyMode = AmountCurrencyMode.BASE;

    /**
     * Filter by institution name (case-insensitive).
     *
     * <p>Uses LIKE query with wildcards: %institution%
     *
     * <p>Example: "chase" will match accounts from "Chase Bank"
     */
    private String institution;

    /**
     * Filter accounts with a low balance (below the notification threshold).
     *
     * <p>When true, only open accounts below the configured low-balance threshold are returned.
     */
    private Boolean lowBalance;

    /** Select open accounts with locked (true) or available (false) capital. */
    private Boolean lockedCapital;

    /**
     * Checks if any search criteria is provided.
     *
     * @return true if at least one filter is set, false if all fields are null
     */
    public boolean hasAnyCriteria() {
        return keyword != null
                || type != null
                || currency != null
                || isActive != null
                || balanceMin != null
                || balanceMax != null
                || balanceExact != null
                || institution != null
                || lockedCapital != null
                || Boolean.TRUE.equals(lowBalance);
    }
}
