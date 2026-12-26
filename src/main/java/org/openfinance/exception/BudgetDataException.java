package org.openfinance.exception;

/** Stored values or totals are unavailable. Never attach raw input to this exception. */
public class BudgetDataException extends RuntimeException {
    public BudgetDataException(String message) {
        super(message);
    }
}
