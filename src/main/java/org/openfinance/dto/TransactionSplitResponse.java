package org.openfinance.dto;

import java.math.BigDecimal;
import java.util.List;
import lombok.AccessLevel;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import lombok.Singular;

/**
 * Data Transfer Object returned to clients for a single split line of a transaction.
 *
 * <p>Contains decrypted description and denormalized category metadata (name, icon, color) so that
 * the frontend does not need additional category look-ups.
 *
 * <p>Requirement REQ-SPL-2.3: Include splits in GET /transactions/{id} response
 *
 * <p>Requirement REQ-SPL-2.4: Include splits in list/search responses
 *
 * <p>Requirement REQ-SPL-4.3: Each split line shows category icon/color, name, amount, optional
 * description
 *
 * @see TransactionResponse
 * @see TransactionSplitRequest
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor(access = AccessLevel.PRIVATE)
public class TransactionSplitResponse {

    /** Unique identifier of this split line. */
    private Long id;

    /** ID of the parent transaction this split belongs to. */
    private Long transactionId;

    /** ID of the category assigned to this split line (may be null). */
    private Long categoryId;

    private org.openfinance.entity.LoanComponent loanComponent;

    /** INCOME credits the parent account, EXPENSE debits it. Null inherits the parent. */
    private org.openfinance.entity.TransactionType direction;

    /** The other account, for either an incoming or outgoing internal transfer. */
    private Long toAccountId;

    /** Identifies an existing posting on edit. New lines must omit this. */
    private Long transferTransactionId;

    /** Positive amount in the other account's currency. Required across currencies. */
    private BigDecimal transferAmount;

    private String transferCurrency;
    private String toAccountName;

    /**
     * Display name of the category (denormalized, null if no category).
     *
     * <p>Requirement REQ-SPL-4.3: Show category name in expanded split view
     */
    private String categoryName;

    /**
     * Icon identifier of the category (denormalized, null if no category).
     *
     * <p>Requirement REQ-SPL-4.3: Show category icon in expanded split view
     */
    private String categoryIcon;

    /**
     * Hex color of the category (denormalized, null if no category).
     *
     * <p>Requirement REQ-SPL-4.3: Show category color in expanded split view
     */
    private String categoryColor;

    /** Amount allocated to this split line. */
    private BigDecimal amount;

    /**
     * Optional description for this split line (decrypted).
     *
     * <p>Requirement REQ-SPL-1.1: Optional description per split
     */
    private String description;

    /** Tags belonging to this part only. */
    @Singular private List<String> tags;

    public List<String> getTags() {
        return tags == null ? List.of() : List.copyOf(tags);
    }

    public void setTags(List<String> tags) {
        this.tags = tags == null ? List.of() : List.copyOf(tags);
    }
}
