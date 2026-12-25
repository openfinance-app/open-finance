package org.openfinance.dto;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.LocalDate;
import org.openfinance.entity.AssetValuationMode;

public record PropertyValuationRequest(
        @NotNull LocalDate effectiveDate,
        @NotNull AssetValuationMode valuationMode,
        @DecimalMin("0") @Digits(integer = 26, fraction = 18) BigDecimal value) {
    @AssertTrue(message = "{asset.valuation.value}")
    public boolean isValueValid() {
        return valuationMode == null
                || (valuationMode == AssetValuationMode.MANUAL) == (value != null);
    }
}
