package org.openfinance.exception;

import lombok.Getter;

/** Only these codes may cross the bank API boundary. Upstream messages can include credentials. */
@Getter
public class BankSyncException extends RuntimeException {
    public enum Code {
        LOCKED,
        CONFIGURATION,
        INVALID_SETUP,
        AUTHORIZATION,
        CONSENT_UNAVAILABLE,
        CONSENT_DENIED,
        CONSENT_FAILED,
        EXPIRED,
        PROVIDER,
        RATE_LIMIT,
        INVALID_REDIRECT,
        INVALID_DATA,
        INCOMPLETE,
        MISSING_ACCOUNT,
        MAPPING,
        PAUSED,
        BUSY,
        REVIEW_CHANGED,
        REVIEW_LINKED,
        CHALLENGE
    }

    private final Code code;

    public BankSyncException(Code code) {
        super(code.name());
        this.code = code;
    }
}
