package org.openfinance.exception;

/** Safe feedback for a tool caller. Never include a ledger value or raw exception message. */
public class TransactionEditException extends RuntimeException {
    public TransactionEditException(String reason) {
        super(reason);
    }
}
