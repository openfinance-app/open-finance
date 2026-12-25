package org.openfinance.dto;

import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Digits;
import jakarta.validation.constraints.NotNull;
import java.math.BigDecimal;
import java.time.LocalDate;
import org.openfinance.entity.AssetCondition;
import org.openfinance.entity.AssetValuationMode;

/** A total for all units in the asset's own currency, or the start of automatic valuation. */
public record AssetValuationRequest(
        @NotNull LocalDate effectiveDate,
        @NotNull AssetValuationMode valuationMode,
        @DecimalMin("0") @Digits(integer = 26, fraction = 18) BigDecimal value,
        @DecimalMin("0.01") @DecimalMax("100") @Digits(integer = 3, fraction = 2)
                BigDecimal depreciationRate,
        @DecimalMin("0") @DecimalMax("100") @Digits(integer = 3, fraction = 2)
                BigDecimal residualPercent,
        AssetCondition condition) {
    /**
     * Older clients may send a complete saved schedule. New periods need only the method and date.
     */
    @AssertTrue(message = "{asset.valuation.settings}")
    public boolean isSettingsValid() {
        if (depreciationRate == null && residualPercent == null) return condition == null;
        return valuationMode == AssetValuationMode.AUTOMATIC
                && depreciationRate != null
                && residualPercent != null;
    }

    @AssertTrue(message = "{asset.valuation.value}")
    public boolean isValueValid() {
        return valuationMode == null
                || (valuationMode == AssetValuationMode.MANUAL) == (value != null);
    }
}
