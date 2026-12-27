package org.openfinance.dto;

import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Positive;
import java.math.BigDecimal;
import java.time.Instant;
import org.openfinance.validation.ValidCurrency;

/** The existing statement determines direction. Only a different currency needs another amount. */
public record TransferConversionRequest(
        @NotNull(message = "{transaction.account.required}") @Positive Long otherAccountId,
        @NotBlank(message = "{account.currency.required}") @ValidCurrency String otherCurrency,
        @DecimalMin(value = "0", inclusive = false, message = "{transaction.amount.greater}")
                @Digits(integer = 26, fraction = 18, message = "{transaction.amount.digits}")
                BigDecimal otherAmount,
        Instant updatedAt,
        @Valid TransactionRequest changes) {}
