package org.openfinance.entity;

/**
 * Enum representing the field of an imported transaction that a rule condition targets.
 *
 * <p>Requirement: REQ-TR-2.1
 */
public enum RuleConditionField {

    /** Statement description, original card text, or the combined payee and notes on import. */
    DESCRIPTION,

    /** Payee only, without the memo appended. */
    PAYEE,

    /** Imported comment/memo only. */
    MEMO,

    /** The numeric amount of the imported transaction (absolute value used for comparison). */
    AMOUNT,

    /** The derived transaction type: INCOME (positive amount) or EXPENSE (negative amount). */
    TRANSACTION_TYPE
}
