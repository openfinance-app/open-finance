package org.openfinance.dto;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.util.TagsDeserializer;

/**
 * Data Transfer Object for creating or replacing a single split line within a transaction.
 *
 * <p>Each line is either a category allocation or a transfer to or from another account. The signed
 * amounts must add up exactly to the signed statement total. Amounts are positive and the direction
 * determines the sign. Older category-only requests inherit the parent direction.
 *
 * <p>Requirement REQ-SPL-2.1: Accept splits array on POST /transactions
 *
 * <p>Requirement REQ-SPL-2.2: Accept splits array on PUT /transactions/{id}
 *
 * <p>Requirement REQ-SPL-1.1: categoryId, amount, description per split
 *
 * @see TransactionRequest
 * @see TransactionSplitResponse
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class TransactionSplitRequest {

    /**
     * ID of the category for this split line (optional).
     *
     * <p>If omitted, the split line is uncategorized.
     *
     * <p>Requirement REQ-SPL-1.1: Optional categoryId per split
     */
    private Long categoryId;

    private org.openfinance.entity.LoanComponent loanComponent;

    /** INCOME credits the parent account, EXPENSE debits it. Null inherits the parent. */
    private org.openfinance.entity.TransactionType direction;

    /** The other account, for either an incoming or outgoing internal transfer. */
    private Long toAccountId;

    /** Identifies an existing posting on edit. New lines must omit this. */
    private Long transferTransactionId;

    /** Positive amount in the other account's currency. Required across currencies. */
    @DecimalMin(value = "0", inclusive = false, message = "{split.amount.min}")
    @Digits(integer = 26, fraction = 18, message = "{transactionSplit.amount.digits}")
    private BigDecimal transferAmount;

    /**
     * Amount allocated to this split line (required, must be &gt; 0).
     *
     * <p>The signed sum of all splits must equal the signed parent transaction amount exactly.
     *
     * <p>Requirement REQ-SPL-1.1: Amount field; REQ-SPL-1.2: Sum constraint
     */
    @NotNull(message = "{split.amount.required}")
    @DecimalMin(value = "0", inclusive = false, message = "{split.amount.min}")
    @Digits(integer = 26, fraction = 18, message = "{split.amount.digits}")
    private BigDecimal amount;

    /**
     * Optional description for this split line (max 255 characters).
     *
     * <p>Will be encrypted before storage.
     *
     * <p>Requirement REQ-SPL-1.1: Optional description per split
     */
    @Size(max = 255, message = "{transfer.description.max}")
    private String description;

    /** Tags for this part; accepts an array or comma-separated string. Empty clears tags. */
    @Size(max = 500, message = "{transaction.tags.size}")
    @JsonDeserialize(using = TagsDeserializer.class)
    private String tags;
}
