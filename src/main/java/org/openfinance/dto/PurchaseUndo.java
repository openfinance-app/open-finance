package org.openfinance.dto;

/** Effects of reversing one complete recorded purchase, including a completed plan. */
public record PurchaseUndo(
        Long historyId,
        boolean canUndo,
        String unavailableReason,
        boolean restoresPlan,
        Payment payment,
        Financing financing) {
    public enum Payment {
        NONE,
        CREATED,
        LINKED
    }

    public enum Financing {
        NONE,
        NEW_LOAN,
        EXISTING_LOAN_DRAW,
        LINKED
    }
}
