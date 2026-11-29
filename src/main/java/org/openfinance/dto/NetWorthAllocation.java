package org.openfinance.dto;

import java.math.BigDecimal;
import java.util.List;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.entity.AssetType;

/**
 * DTO representing a single category in the net worth allocation breakdown.
 *
 * <p>Shows the distribution of the user's net worth across different asset classes (e.g., cash,
 * investments, real estate) and liabilities (e.g., loans, credit cards).
 *
 * <p>Task: Dashboard Net Worth Allocation Card
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class NetWorthAllocation {

    public enum Kind {
        ACCOUNT,
        ASSET,
        LIABILITY
    }

    @Builder
    public record Contributor(
            Kind kind,
            Long id,
            String name,
            BigDecimal value,
            Long institutionId,
            AssetType assetType,
            String symbol) {}

    private List<Contributor> contributors;

    /** Category name (e.g., "Cash & Savings", "Investments", "Real Estate", "Mortgages") */
    private String category;

    /** Total value in this category Positive for assets, negative for liabilities */
    private BigDecimal value;

    /** Nonnegative share of the total absolute asset and liability balances shown in the treemap */
    private BigDecimal percentage;

    /** Number of items (accounts, assets, or liabilities) in this category */
    private Integer itemCount;

    /** Flag indicating if this is a liability category (true) or asset category (false) */
    private Boolean isLiability;

    /** User's base currency for the value */
    private String currency;

    /** Color code for treemap visualization (optional, can be computed on frontend) */
    private String color;
}
