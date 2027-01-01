package org.openfinance.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.HashSet;
import java.util.Set;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.entity.TransactionType;

/**
 * Data Transfer Object for transaction search criteria.
 *
 * <p>This DTO is used to build dynamic queries for searching transactions. All fields are optional
 * - if a field is null, it won't be included in the search filter. Multiple criteria can be
 * combined (AND logic).
 *
 * <p><strong>Supported Search Filters:</strong>
 *
 * <ul>
 *   <li><strong>keyword</strong> - Search in description, notes, payee (case-insensitive, partial
 *       match)
 *   <li><strong>accountId</strong> - Filter by specific account
 *   <li><strong>categoryId, categoryIds</strong> - Match any selected category
 *   <li><strong>type</strong> - Filter by transaction type (INCOME, EXPENSE, TRANSFER)
 *   <li><strong>dateFrom, dateTo</strong> - Filter by date range (inclusive)
 *   <li><strong>amountMin, amountMax</strong> - Filter by amount range
 *   <li><strong>tags</strong> - Search transactions containing specific tags
 *   <li><strong>isReconciled</strong> - Filter by reconciliation status
 * </ul>
 *
 * <p>Requirement REQ-2.3.5: Transaction search and filtering
 *
 * @see org.openfinance.entity.Transaction
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class TransactionSearchCriteria {

    private Long recordId;

    /**
     * Keyword to search in description, notes, and payee fields (case-insensitive).
     *
     * <p>Uses LIKE query with wildcards: %keyword%
     *
     * <p>Example: "grocery" will match "Grocery store", "Buy groceries", etc.
     */
    private String keyword;

    /**
     * When true, {@link #keyword} is treated as a case-insensitive regular expression instead of a
     * plain substring. Invalid patterns simply match nothing.
     */
    @Builder.Default private boolean keywordRegex = false;

    /**
     * Filter by specific account ID.
     *
     * <p>If null, includes transactions from all user accounts.
     */
    private Long accountId;

    /** Only postings from this import session. */
    private Long importSessionId;

    /** Restrict results to transactions originating from bank sync, including confirmed ones. */
    private Boolean bankSynced;

    /** Restrict results to bank postings still awaiting review. */
    private Boolean bankReviewPending;

    private Boolean aiReviewPending;

    /** Restrict results to payments with one or more split lines. */
    private Boolean hasSplits;

    /** Single category links and multi-category selections share the same allocation filter. */
    private Long categoryId;

    private Set<Long> categoryIds;

    /** Include unassigned allocations alongside named categories. noCategory remains exclusive. */
    private Boolean includeUncategorized;

    private Boolean includeSubcategories;

    public boolean hasNamedCategories() {
        return categoryId != null || (categoryIds != null && !categoryIds.isEmpty());
    }

    public boolean acceptsUncategorized() {
        return Boolean.TRUE.equals(includeUncategorized)
                || (Boolean.TRUE.equals(noCategory) && !hasNamedCategories());
    }

    public boolean hasCategoryFilter() {
        return hasNamedCategories() || acceptsUncategorized();
    }

    public Set<Long> requestedCategoryIds() {
        Set<Long> ids = new HashSet<>();
        if (categoryIds != null) ids.addAll(categoryIds);
        if (categoryId != null) ids.add(categoryId);
        ids.remove(null);
        return ids;
    }

    /**
     * Filter by transaction type (INCOME, EXPENSE, TRANSFER).
     *
     * <p>If null, includes all transaction types.
     */
    private TransactionType type;

    /** Restrict cash-flow views to cash movements, excluding transfers and units-only postings. */
    private Boolean excludeTransfers;

    /**
     * Filter transactions on or after this date (inclusive).
     *
     * <p>If null, no lower date bound.
     */
    @org.springframework.format.annotation.DateTimeFormat(
            iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE)
    private LocalDate dateFrom;

    /**
     * Filter transactions on or before this date (inclusive).
     *
     * <p>If null, no upper date bound.
     */
    @org.springframework.format.annotation.DateTimeFormat(
            iso = org.springframework.format.annotation.DateTimeFormat.ISO.DATE)
    private LocalDate dateTo;

    /**
     * Filter transactions with amount magnitude in the selected currency greater than or equal to
     * this value.
     *
     * <p>If null, no lower amount bound.
     */
    private BigDecimal amountMin;

    /**
     * Filter transactions with amount magnitude in the selected currency less than or equal to this
     * value.
     *
     * <p>If null, no upper amount bound.
     */
    private BigDecimal amountMax;

    /** Exact amount in the selected comparison currency (numeric equality, no rounding). */
    private BigDecimal amountExact;

    @Builder.Default private AmountCurrencyMode amountCurrencyMode = AmountCurrencyMode.BASE;

    /**
     * Search for transactions containing specific tags (comma-separated).
     *
     * <p>Uses LIKE query: tags field contains this value.
     *
     * <p>Example: "business" will match transactions with tags "business,travel" or "business"
     */
    private String tags;

    /** Exact tag selected in the list, including split tags. */
    private String tag;

    /**
     * Filter by payee name (case-insensitive, exact or partial match depending on specification).
     *
     * <p>If null, includes all payees.
     */
    private String payee;

    private Boolean payeeExact;

    /**
     * Filter by reconciliation status.
     *
     * <p>If null, includes both reconciled and unreconciled transactions.
     *
     * <ul>
     *   <li>true - only reconciled transactions
     *   <li>false - only unreconciled transactions
     * </ul>
     */
    private Boolean isReconciled;

    /**
     * Filter for transactions with no category assigned.
     *
     * <p>When true, only transactions where categoryId IS NULL are returned. Mirrors the
     * notification logic for uncategorized transactions.
     */
    private Boolean noCategory;

    /**
     * Filter for transactions with no payee assigned.
     *
     * <p>When true, only transactions where payee IS NULL or empty are returned. Mirrors the
     * notification logic for transactions without payees.
     */
    private Boolean noPayee;

    /**
     * Filter by linked real estate property ID.
     *
     * <p>If null, includes transactions linked to any (or no) property.
     */
    private Long realEstateId;

    /**
     * Filter by linked asset ID.
     *
     * <p>If null, includes transactions linked to any (or no) asset.
     */
    private Long assetId;

    /**
     * Filter by linked liability ID.
     *
     * <p>If null, includes transactions linked to any (or no) liability.
     */
    private Long liabilityId;

    /**
     * Checks if any search criteria is provided.
     *
     * @return true if at least one filter is set, false if all fields are null
     */
    public boolean hasAnyCriteria() {
        return keyword != null
                || accountId != null
                || importSessionId != null
                || Boolean.TRUE.equals(bankSynced)
                || Boolean.TRUE.equals(bankReviewPending)
                || Boolean.TRUE.equals(aiReviewPending)
                || Boolean.TRUE.equals(hasSplits)
                || hasCategoryFilter()
                || type != null
                || Boolean.TRUE.equals(excludeTransfers)
                || dateFrom != null
                || dateTo != null
                || amountMin != null
                || amountMax != null
                || amountExact != null
                || tags != null
                || tag != null
                || payee != null
                || isReconciled != null
                || Boolean.TRUE.equals(noPayee)
                || realEstateId != null
                || assetId != null
                || liabilityId != null;
    }
}
