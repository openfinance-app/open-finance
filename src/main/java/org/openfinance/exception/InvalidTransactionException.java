package org.openfinance.exception;

import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.ResponseStatus;

/**
 * Exception thrown when a transaction request contains invalid data or violates business rules.
 *
 * <p>This exception is thrown when:
 *
 * <ul>
 *   <li>TRANSFER transaction has same source and destination account
 *   <li>TRANSFER transaction has a category (transfers should not be categorized)
 *   <li>Account doesn't belong to the user
 *   <li>Currency doesn't match account currency
 *   <li>Amount is negative or zero
 * </ul>
 *
 * <p>Requirement REQ-2.4.1.1: Transaction validation and business rule enforcement
 *
 * <p>Requirement REQ-2.4.1.4: Transfer transactions must have different source and destination
 *
 * @see org.openfinance.entity.Transaction
 * @since 1.0
 */
@ResponseStatus(HttpStatus.BAD_REQUEST)
public class InvalidTransactionException extends RuntimeException implements LocalizableException {

    private final String messageKey;
    private final Object[] messageArgs;

    public static InvalidTransactionException removal(String reason, String message) {
        return new InvalidTransactionException(message, "error.removal." + reason);
    }

    public static InvalidTransactionException invalidPropertyCapitalization() {
        return new InvalidTransactionException(
                "Adding property cost requires a direct property payment; a value increase requires adding its cost",
                "error.disbursement.propertyCapitalization");
    }

    private InvalidTransactionException(String message, String messageKey, Object... messageArgs) {
        super(message);
        this.messageKey = messageKey;
        this.messageArgs = messageArgs.clone();
    }

    public static InvalidTransactionException assetValuation(String key, String message) {
        return new InvalidTransactionException(message, "error.asset.valuation." + key);
    }

    public static InvalidTransactionException liabilityConversion(String key, String message) {
        return new InvalidTransactionException(message, "error.liabilityConversion." + key);
    }

    public static InvalidTransactionException splitPosting() {
        return new InvalidTransactionException(
                "Edit or delete this transfer from the payment that contains it.",
                "error.transaction.splitPosting");
    }

    public static InvalidTransactionException transferConversionUnavailable() {
        return new InvalidTransactionException(
                "Only a single, unlinked income or expense can become a transfer.",
                "error.transaction.transferConversionUnavailable");
    }

    public static InvalidTransactionException correction(String key, String message) {
        return new InvalidTransactionException(message, "error.transaction.correction." + key);
    }

    public static InvalidTransactionException transferEdit() {
        return new InvalidTransactionException(
                "Cannot update transfer transactions individually. Use the transfer editor.",
                "error.transaction.transferEdit");
    }

    public static InvalidTransactionException splitExchangeAmount() {
        return new InvalidTransactionException(
                "Enter the corresponding amount in the other account's currency.",
                "error.transaction.splitExchangeAmount");
    }

    public static InvalidTransactionException recurringEndBeforeNext() {
        return new InvalidTransactionException(
                "End date cannot be before next occurrence date", "error.recurring.endBeforeNext");
    }

    public static InvalidTransactionException recurringEndInPast() {
        return new InvalidTransactionException(
                "End date cannot be in the past", "error.recurring.endInPast");
    }

    public static InvalidTransactionException metadataCategoryRequiresIndividualEdit() {
        return new InvalidTransactionException(
                "Category bulk edits do not apply to transfers or split transactions; edit split categories individually",
                "error.metadata.category.individual");
    }

    public static InvalidTransactionException metadataRequiresPhysicalAsset() {
        return new InvalidTransactionException(
                "Brand and model apply only to physical assets", "error.metadata.asset.physical");
    }

    public static InvalidTransactionException investment(
            String key, String message, Object... args) {
        return new InvalidTransactionException(message, "error.investment." + key, args);
    }

    /**
     * Constructs a new InvalidTransactionException with the specified message.
     *
     * @param message the detail message explaining the validation failure
     */
    public InvalidTransactionException(String message) {
        super(message);
        this.messageKey = "error.transaction.invalid";
        this.messageArgs = new Object[] {message};
    }

    /**
     * Constructs a new InvalidTransactionException with a message and cause.
     *
     * @param message the detail message
     * @param cause the cause of the exception
     */
    public InvalidTransactionException(String message, Throwable cause) {
        super(message, cause);
        this.messageKey = "error.transaction.invalid";
        this.messageArgs = new Object[] {message};
    }

    /**
     * Factory method for account ownership violation.
     *
     * @param accountId the account ID that doesn't belong to the user
     * @param userId the user ID attempting to use the account
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException accountNotOwnedByUser(Long accountId, Long userId) {
        return new InvalidTransactionException(
                String.format("Account with ID %d does not belong to user %d", accountId, userId),
                "error.transaction.accountUnavailable");
    }

    /**
     * Factory method for transfer with same source and destination.
     *
     * @param accountId the account ID used for both source and destination
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException sameTransferAccounts(Long accountId) {
        return new InvalidTransactionException(
                String.format(
                        "Transfer source and destination accounts cannot be the same (account ID: %d)",
                        accountId),
                "error.transaction.sameAccounts");
    }

    /**
     * Factory method for transfer with category assigned.
     *
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException transferWithCategory() {
        return new InvalidTransactionException(
                "TRANSFER transactions should not have a category assigned",
                "error.transaction.transferCategory");
    }

    /**
     * Factory method for transfer missing destination account.
     *
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException transferMissingDestination() {
        return new InvalidTransactionException(
                "TRANSFER transactions must have a destination account (toAccountId)",
                "error.transaction.transferDestination");
    }

    /**
     * Factory method for invalid amount (zero or negative).
     *
     * @param amount the invalid amount
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException invalidAmount(String amount) {
        return new InvalidTransactionException(
                String.format(
                        "Invalid transaction amount: %s. Amount must be greater than zero", amount),
                "error.transaction.amount");
    }

    /**
     * Factory method for currency mismatch between account and transaction.
     *
     * @param accountCurrency the account currency
     * @param transactionCurrency the transaction currency
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException currencyMismatch(
            String accountCurrency, String transactionCurrency) {
        return new InvalidTransactionException(
                String.format(
                        "Transaction currency %s does not match account currency %s",
                        transactionCurrency, accountCurrency),
                "error.transaction.currencyMismatch",
                transactionCurrency,
                accountCurrency);
    }

    /**
     * Factory method for incomplete/invalid original-conversion details (all-or-nothing).
     *
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException incompleteConversionDetails() {
        return new InvalidTransactionException(
                "Conversion details must be provided together and valid: originalAmount (> 0),"
                        + " originalCurrency (3 to 10 letters), and conversionRate (> 0).",
                "error.transaction.conversionDetails");
    }

    /**
     * Factory method for currency mismatch between a linked liability and a transaction.
     *
     * @param transactionCurrency the transaction (movement) currency
     * @param liabilityCurrency the liability currency
     * @param liabilityId the liability ID
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException liabilityCurrencyMismatch(
            String transactionCurrency, String liabilityCurrency, Long liabilityId) {
        return new InvalidTransactionException(
                String.format(
                        "Transaction currency %s does not match currency %s of liability %d",
                        transactionCurrency, liabilityCurrency, liabilityId),
                "error.transaction.liabilityCurrency",
                transactionCurrency,
                liabilityCurrency);
    }

    /**
     * Factory method for currency mismatch between a linked property/asset improvement and a
     * transaction (mirrors {@link #liabilityCurrencyMismatch}).
     *
     * @param movementCurrency the transaction (movement) currency
     * @param instrumentCurrency the property/asset currency
     * @param instrumentId the property/asset ID
     * @param instrumentType "property" or "asset"
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException improvementCurrencyMismatch(
            String movementCurrency,
            String instrumentCurrency,
            Long instrumentId,
            String instrumentType) {
        return new InvalidTransactionException(
                String.format(
                        "Transaction currency %s does not match currency %s of the linked %s %d",
                        movementCurrency, instrumentCurrency, instrumentType, instrumentId),
                "error.transaction.improvementCurrency",
                movementCurrency,
                instrumentCurrency);
    }

    /**
     * Factory method for a missing exchange rate between two currencies (e.g. an FX repayment
     * preview whose input currency cannot be converted).
     *
     * @param fromCurrency the source currency code
     * @param toCurrency the target currency code
     * @return a new InvalidTransactionException
     */
    public static InvalidTransactionException exchangeRateUnavailable(
            String fromCurrency, String toCurrency) {
        return new InvalidTransactionException(
                String.format(
                        "No exchange rate available to convert %s to %s — update exchange rates"
                                + " and try again",
                        fromCurrency, toCurrency),
                "error.transaction.exchangeRateUnavailable",
                fromCurrency,
                toCurrency);
    }

    @Override
    public String getMessageKey() {
        return messageKey;
    }

    @Override
    public Object[] getMessageArgs() {
        return messageArgs.clone();
    }
}
