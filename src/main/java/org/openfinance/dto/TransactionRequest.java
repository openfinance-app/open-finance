package org.openfinance.dto;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.PaymentMethod;
import org.openfinance.entity.TransactionType;
import org.openfinance.util.TagsDeserializer;
import org.openfinance.validation.ValidCurrency;

/**
 * Data Transfer Object for creating or updating a transaction.
 *
 * <p>This DTO is used for both POST (create) and PUT (update) operations. Validation annotations
 * ensure data integrity before processing.
 *
 * <p>Requirement REQ-2.3.1: Transaction creation with account, amount, category, and date
 *
 * <p>Requirement REQ-2.3.2: Transaction updates
 *
 * @see org.openfinance.entity.Transaction
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class TransactionRequest {
    @Valid private TransactionCorrection.Choice correction;
    @Valid private InvestmentMovementRequest investment;
    @com.fasterxml.jackson.annotation.JsonIgnore private boolean investmentPresent;

    @com.fasterxml.jackson.annotation.JsonSetter("investment")
    public void setInvestment(InvestmentMovementRequest investment) {
        this.investment = investment;
        this.investmentPresent = true;
    }

    public boolean isInvestmentPresent() {
        return investmentPresent || investment != null;
    }

    /**
     * ID of the account this transaction belongs to.
     *
     * <p>For TRANSFER transactions, this is the source account (money leaving).
     *
     * <p>Requirement REQ-2.3.1: Transaction must be associated with an account
     */
    @NotNull(message = "{transaction.account.required}")
    private Long accountId;

    /**
     * ID of the destination account (only for TRANSFER transactions).
     *
     * <p>For INCOME and EXPENSE transactions, this should be null.
     *
     * <p>Requirement REQ-2.3.4: Support for transfers between accounts
     */
    private Long toAccountId;

    /**
     * Type of transaction: INCOME, EXPENSE, or TRANSFER.
     *
     * <p>Requirement REQ-2.3.1: Classify transactions by type
     */
    @NotNull(message = "{transaction.type.required}")
    private TransactionType type;

    /**
     * Amount of the transaction.
     *
     * <p>Must be positive. For expenses, the service layer will handle the sign.
     *
     * <p>Requirement REQ-2.3.1: Record transaction amount
     */
    @NotNull(message = "{transaction.amount.required}")
    @DecimalMin(value = "0", inclusive = false, message = "{transaction.amount.greater}")
    @Digits(integer = 26, fraction = 18, message = "{transaction.amount.digits}")
    private BigDecimal amount;

    /**
     * Currency code in ISO 4217 format (e.g., "USD", "EUR", "GBP").
     *
     * <p>Should match the account's currency for consistency.
     *
     * <p>Requirement REQ-2.8: Multi-currency support
     */
    @NotBlank(message = "{account.currency.required}")
    @ValidCurrency
    private String currency;

    /**
     * Original (pre-conversion) amount the user entered, in {@link #originalCurrency}. Sent
     * together with {@link #originalCurrency} and {@link #conversionRate} when the entered currency
     * differs from the account currency; otherwise null. All three are validated all-or-nothing.
     */
    @Digits(integer = 26, fraction = 18, message = "{transaction.amount.digits}")
    private BigDecimal originalAmount;

    /** ISO 4217 currency originally entered (e.g. "USD"). Null when no conversion was applied. */
    @Size(min = 3, max = 10, message = "{transaction.currency.size}")
    @ValidCurrency
    private String originalCurrency;

    /**
     * Applied rate: {@code 1 originalCurrency = conversionRate * currency}. Null when no
     * conversion.
     */
    @DecimalMin(value = "0", inclusive = false, message = "{transaction.amount.greater}")
    @Digits(integer = 34, fraction = 48, message = "{transaction.amount.digits}")
    private BigDecimal conversionRate;

    /**
     * ID of the category this transaction belongs to (optional).
     *
     * <p>Any category owned by the user can be used for income or expense.
     *
     * <p>For TRANSFER transactions, category is typically null.
     *
     * <p>Requirement REQ-2.3.1: Categorize transactions
     */
    private Long categoryId;

    /** Keep an intentionally empty category when the payee has a default category. */
    private boolean explicitlyUncategorized;

    /**
     * Date when the transaction occurred.
     *
     * <p>Not the same as createdAt - this is the actual transaction date (e.g., purchase date,
     * deposit date). Can be in the past or future.
     *
     * <p>Note: Future dates are allowed for financial planning purposes. For recurring scheduled
     * transactions, use RecurringTransaction instead.
     *
     * <p>Requirement REQ-2.3.1: Record transaction date
     */
    @NotNull(message = "{transaction.date.required}")
    private LocalDate date;

    /**
     * Brief description of the transaction (optional, encrypted).
     *
     * <p>Examples: "Grocery shopping at Walmart", "Monthly salary"
     *
     * <p>Requirement REQ-2.3.1: Add transaction descriptions
     */
    @Size(max = 255, message = "{transaction.description.max}")
    private String description;

    /**
     * Additional notes about the transaction (optional, encrypted).
     *
     * <p>More detailed information than description. For user's reference.
     *
     * <p>Requirement REQ-2.3.1: Add detailed notes
     */
    @Size(max = 1000, message = "{transaction.notes.max}")
    private String notes;

    /**
     * Comma-separated tags for organization (optional).
     *
     * <p>Examples: "business,client-meeting,reimbursable"
     *
     * <p>Requirement REQ-2.3.5: Tag transactions for search/filtering
     */
    @Size(max = 500, message = "{transaction.tags.max}")
    @JsonDeserialize(using = TagsDeserializer.class)
    private String tags;

    /** Tags from the receiving statement row. Null inherits the source tags, empty clears them. */
    @com.fasterxml.jackson.annotation.JsonIgnore private String importedDestinationTags;

    /** Description from the receiving statement row. Null inherits the source, empty clears it. */
    @com.fasterxml.jackson.annotation.JsonIgnore private String importedDestinationDescription;

    /** Receiving statement notes. Null inherits the source notes, empty clears them. */
    @com.fasterxml.jackson.annotation.JsonIgnore private String importedDestinationNotes;

    /** Internal origin for both postings of a transfer created by an import. */
    @com.fasterxml.jackson.annotation.JsonIgnore private Long importSessionId;

    /**
     * Optional payee name (person or merchant).
     *
     * <p>Examples: "Amazon", "John Doe", "Starbucks"
     *
     * <p>Requirement REQ-2.3.1: Track payee information
     */
    @Size(max = 100, message = "{transaction.payee.max}")
    private String payee;

    /**
     * Payment method used for this transaction (optional).
     *
     * <p>How the transaction was paid: cash, cheque, credit card, debit card, bank transfer,
     * deposit, standing order, direct debit, online, or other.
     *
     * <p>Requirement REQ-2.3.1: Track payment method
     */
    private PaymentMethod paymentMethod;

    /**
     * Flag indicating whether the transaction has been reconciled with bank statement.
     *
     * <p>Defaults to false. Users manually mark transactions as reconciled.
     *
     * <p>Requirement REQ-2.3.3: Support transaction reconciliation
     */
    @Builder.Default private Boolean isReconciled = false;

    /**
     * Optional ID of a liability that this transaction is a payment for.
     *
     * <p>When set, this transaction (typically EXPENSE) is linked to a loan, mortgage, or other
     * liability. This allows tracking of loan payments and computing the breakdown of principal,
     * interest, and fees paid.
     *
     * <p>Requirement REQ-LIA-4: Transaction-liability linking
     */
    private Long liabilityId;

    /** Optional ID of a liability tranche this transaction is associated with. */
    private Long trancheId;

    /** Optional ID of a real estate property this transaction is associated with. */
    private Long realEstateId;

    /** Optional ID of an asset this transaction is associated with. */
    private Long assetId;

    /** Classification of the financial movement (e.g. DISBURSEMENT, REPAYMENT). */
    private MovementType movementType;

    /** Optional market-value increase in the linked item's currency, independent of cost. */
    @DecimalMin("0")
    @Digits(integer = 26, fraction = 18)
    private BigDecimal valuationChange;

    /** Principal component in liability currency; zero for interest, insurance and fees. */
    private BigDecimal principalAmount;

    /**
     * Optional list of split lines for this transaction.
     *
     * <p>When present, the transaction amount is distributed across the provided split entries. The
     * sum of all split amounts must equal {@code amount} exactly. Splits are only valid for INCOME
     * and EXPENSE transactions — not TRANSFER.
     *
     * <p>Requirement REQ-SPL-2.1: Accept splits on POST
     *
     * <p>Requirement REQ-SPL-2.2: Accept splits on PUT (replace existing)
     *
     * <p>Requirement REQ-SPL-1.5: Splits only for INCOME/EXPENSE
     */
    @Valid private List<@NotNull TransactionSplitRequest> splits;

    /**
     * Validates that DISBURSEMENT movements link to a liability.
     *
     * <p>Called by Jakarta Bean Validation during full-request validation.
     *
     * @return true when movementType is not DISBURSEMENT or liabilityId is set
     */
    @AssertTrue(message = "{transaction.movement.disbursement}")
    private boolean isDisbursementCoherent() {
        if (movementType == MovementType.DISBURSEMENT) {
            return liabilityId != null;
        }
        return true;
    }

    /**
     * Validates that improvement and maintenance movements link to a property or an asset.
     *
     * <p>Called by Jakarta Bean Validation during full-request validation.
     *
     * @return true when movementType is not CAPITAL_IMPROVEMENT/MAINTENANCE or a link is set
     */
    @AssertTrue(message = "{transaction.movement.improvement}")
    private boolean isImprovementCoherent() {
        if (movementType == MovementType.CAPITAL_IMPROVEMENT
                || movementType == MovementType.MAINTENANCE) {
            return realEstateId != null || assetId != null;
        }
        return true;
    }

    /**
     * Validates that a transaction links to at most ONE instrument (liability, property or asset) —
     * a movement cannot simultaneously hit a liability balance and a property/asset cost basis
     * (Task 6 deferred minor; mirrored service-side in {@code
     * TransactionService.validateTransactionRequest}).
     *
     * <p>Called by Jakarta Bean Validation during full-request validation.
     *
     * @return true when at most one of liabilityId / realEstateId / assetId is set
     */
    @AssertTrue(message = "{transaction.movement.singleInstrument}")
    private boolean isSingleInstrumentCoherent() {
        int linked = 0;
        if (liabilityId != null) {
            linked++;
        }
        if (realEstateId != null) {
            linked++;
        }
        if (assetId != null) {
            linked++;
        }
        return linked <= 1;
    }
}
