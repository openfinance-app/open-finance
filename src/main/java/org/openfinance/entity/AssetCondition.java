package org.openfinance.entity;

import java.math.BigDecimal;

/** Physical condition relative to normal wear for an item of the same age. */
public enum AssetCondition {
    NEW,
    EXCELLENT,
    GOOD,
    FAIR,
    POOR;

    public BigDecimal valueMultiplier() {
        return switch (this) {
            case NEW -> new BigDecimal("1.10");
            case EXCELLENT -> new BigDecimal("1.05");
            case GOOD -> BigDecimal.ONE;
            case FAIR -> new BigDecimal("0.90");
            case POOR -> new BigDecimal("0.80");
        };
    }

    /**
     * Returns a human-readable display name for the condition.
     *
     * @return formatted string suitable for UI display
     */
    public String getDisplayName() {
        return switch (this) {
            case NEW -> "New";
            case EXCELLENT -> "Excellent";
            case GOOD -> "Good";
            case FAIR -> "Fair";
            case POOR -> "Poor";
        };
    }

    /**
     * Returns the condition description for help text or tooltips.
     *
     * @return detailed description of what this condition means
     */
    public String getDescription() {
        return switch (this) {
            case NEW -> "Brand new, unused, with original packaging and warranty";
            case EXCELLENT -> "Like new, minimal signs of use, fully functional";
            case GOOD -> "Normal wear from regular use, fully functional";
            case FAIR -> "Noticeable wear, may have minor functional issues";
            case POOR -> "Heavy wear, significant cosmetic or functional issues";
        };
    }
}
