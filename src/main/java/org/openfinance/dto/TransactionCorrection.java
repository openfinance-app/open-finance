package org.openfinance.dto;

import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.Objects;
import org.openfinance.exception.InvalidTransactionException;

/** Values read from the ledger while reviewing a linked correction. All amounts use currency. */
public record TransactionCorrection(
        Kind kind,
        BigDecimal amount,
        String currency,
        BigDecimal purchasePrice,
        Long loanId,
        BigDecimal balance,
        BigDecimal draw,
        BigDecimal minDraw,
        BigDecimal maxDraw,
        LocalDate earliestDate,
        LocalDate latestDate) {

    public enum Kind {
        NONE,
        LOCKED,
        PAYMENT_ONLY,
        PURCHASE,
        CONVERTED_DRAW
    }

    public enum Action {
        PAYMENT,
        PRICE,
        FINANCING
    }

    /** Echo the original numbers the user reviewed. The server computes every new amount. */
    public record Choice(
            @NotNull Action action,
            @NotNull BigDecimal amount,
            BigDecimal purchasePrice,
            Long loanId,
            BigDecimal balance,
            BigDecimal draw) {}

    public Action verify(Choice choice) {
        if (choice == null
                || choice.action() == null
                || !matches(amount, choice.amount())
                || !matches(purchasePrice, choice.purchasePrice())
                || !Objects.equals(loanId, choice.loanId())
                || !matches(balance, choice.balance())
                || !matches(draw, choice.draw())) {
            throw reviewRequired();
        }
        return choice.action();
    }

    public static InvalidTransactionException reviewRequired() {
        return InvalidTransactionException.correction(
                "review", "Review the linked amounts again before saving this correction.");
    }

    private static boolean matches(BigDecimal first, BigDecimal second) {
        return first == null ? second == null : second != null && first.compareTo(second) == 0;
    }
}
