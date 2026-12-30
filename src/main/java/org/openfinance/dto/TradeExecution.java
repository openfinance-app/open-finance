package org.openfinance.dto;

import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;

/** An explicit edit. The server verifies the displayed calculation before booking either leg. */
public record TradeExecution(
        @NotNull Source source,
        @NotNull Fixed fixed,
        @NotNull @DecimalMin(value = "0", inclusive = false) @Digits(integer = 52, fraction = 48)
                BigDecimal rate,
        @NotNull @DecimalMin("0") @Digits(integer = 26, fraction = 18) BigDecimal fee) {

    public enum Source {
        RECORDED,
        HISTORICAL,
        MANUAL
    }

    /** BOTH means the user entered two actual fills, so the gross rate is implied by them. */
    public enum Fixed {
        SENT,
        RECEIVED,
        BOTH
    }
}
