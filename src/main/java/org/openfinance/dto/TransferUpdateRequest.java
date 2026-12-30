package org.openfinance.dto;

import com.fasterxml.jackson.databind.annotation.JsonDeserialize;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.math.BigDecimal;
import java.time.LocalDate;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.util.TagsDeserializer;
import org.openfinance.validation.ValidCurrency;

/**
 * Data Transfer Object for updating an existing transfer transaction.
 *
 * <p>This DTO is used for PUT operations to update both sides of a transfer atomically. A transfer
 * consists of two linked transactions (source EXPENSE and destination INCOME) that share a common
 * transferId. This update ensures both transactions remain synchronized.
 *
 * <p>Requirement REQ-2.4.1.4: Transfer transaction updates
 *
 * @see org.openfinance.entity.Transaction
 * @see TransactionRequest
 */
@Data
@Builder(toBuilder = true)
@NoArgsConstructor
@AllArgsConstructor
public class TransferUpdateRequest {
    @jakarta.validation.Valid private InvestmentMovementRequest investment;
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
     * ID of the source account (money leaving this account).
     *
     * <p>This replaces the original source account. The old source account balance will be reversed
     * and the new source account will be debited.
     */
    @NotNull(message = "{transfer.from.account.required}")
    private Long fromAccountId;

    /**
     * ID of the destination account (money entering this account).
     *
     * <p>This replaces the original destination account. The old destination account balance will
     * be reversed and the new destination account will be credited.
     */
    @NotNull(message = "{transfer.to.account.required}")
    private Long toAccountId;

    /**
     * Updated amount for the transfer.
     *
     * <p>Must be positive. This amount will be subtracted from the source account and added to the
     * destination account.
     */
    @NotNull(message = "{transfer.amount.required}")
    @DecimalMin(value = "0", inclusive = false, message = "{transfer.amount.min}")
    @Digits(integer = 26, fraction = 18, message = "{transfer.amount.digits}")
    private BigDecimal amount;

    /**
     * Currency code in ISO 4217 format (e.g., "USD", "EUR", "GBP").
     *
     * <p>Should match the source account's currency.
     *
     * <p>Requirement REQ-2.8: Multi-currency support
     */
    @NotBlank(message = "{account.currency.required}")
    @ValidCurrency
    private String currency;

    @DecimalMin(value = "0", inclusive = false, message = "{transaction.amount.greater}")
    @Digits(integer = 26, fraction = 18, message = "{transaction.amount.digits}")
    private BigDecimal originalAmount;

    @Size(min = 3, max = 10, message = "{transaction.currency.size}")
    @ValidCurrency
    private String originalCurrency;

    @DecimalMin(value = "0", inclusive = false, message = "{transaction.amount.greater}")
    @Digits(integer = 34, fraction = 48, message = "{transaction.amount.digits}")
    private BigDecimal conversionRate;

    /** Separate settlement date, if explicitly edited. Existing statement dates are preserved. */
    private LocalDate receiptDate;

    /** Cash proceeds in the sale currency, which can differ from the bank's settlement currency. */
    @DecimalMin(value = "0", inclusive = false, message = "{transfer.amount.min}")
    @Digits(integer = 26, fraction = 18, message = "{transfer.amount.digits}")
    private BigDecimal receivedAmount;

    /** Received holding units on a purchase or swap. */
    @DecimalMin(value = "0", inclusive = false, message = "{transfer.amount.min}")
    @Digits(integer = 26, fraction = 18, message = "{transfer.amount.digits}")
    private BigDecimal receivedQuantity;

    /** Explicitly reviewed investment transfer terms, omitted for metadata edits. */
    @jakarta.validation.Valid private TradeExecution execution;

    /** Explicit confirmation for a historical draw that changes a converted liability. */
    @jakarta.validation.Valid private TransactionCorrection.Choice correction;

    /** Posting date of the debit. */
    @NotNull(message = "{transfer.date.required}")
    private LocalDate date;

    /**
     * Updated description for the transfer (optional, encrypted).
     *
     * <p>Examples: "Transfer to savings", "Monthly investment contribution"
     */
    @Size(max = 255, message = "{transfer.description.max}")
    private String description;

    /**
     * Updated notes about the transfer (optional, encrypted).
     *
     * <p>Additional details about the transfer purpose or context.
     */
    @Size(max = 1000, message = "{transfer.notes.max}")
    private String notes;

    /**
     * Updated payee name (optional).
     *
     * <p>For transfers, this might be the destination account holder or purpose.
     */
    @Size(max = 100, message = "{transfer.payee.max}")
    private String payee;

    @com.fasterxml.jackson.annotation.JsonIgnore private boolean payeePresent;

    @com.fasterxml.jackson.annotation.JsonSetter("payee")
    public void setPayee(String value) {
        payee = value;
        payeePresent = true;
    }

    public boolean isPayeePresent() {
        return payeePresent || payee != null;
    }

    private org.openfinance.entity.PaymentMethod paymentMethod;
    @com.fasterxml.jackson.annotation.JsonIgnore private boolean paymentMethodPresent;

    @com.fasterxml.jackson.annotation.JsonSetter("paymentMethod")
    public void setPaymentMethod(org.openfinance.entity.PaymentMethod paymentMethod) {
        this.paymentMethod = paymentMethod;
        this.paymentMethodPresent = true;
    }

    public boolean isPaymentMethodPresent() {
        return paymentMethodPresent || paymentMethod != null;
    }

    /**
     * Updated tags for organization (optional).
     *
     * <p>Examples: "monthly-transfer", "investment", "savings"
     */
    @Size(max = 500, message = "{transfer.tags.max}")
    @JsonDeserialize(using = TagsDeserializer.class)
    private String tags;

    /**
     * Set both reconciliation flags only when explicitly requested. Each statement is independent.
     */
    private Boolean isReconciled;
}
