package org.openfinance.dto;

import java.math.BigDecimal;
import java.time.LocalDate;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;
import org.openfinance.entity.LiabilityType;

/**
 * DTO representing the user's borrowing capacity and debt metrics.
 *
 * <p>Calculates available borrowing capacity based on debt-to-income ratio, providing insights into
 * financial health and responsible borrowing limits.
 *
 * <p>Task: Dashboard Borrowing Capacity Card
 */
@Data
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class BorrowingCapacity {

    /** Latest recorded salary or historical average monthly income when no salary is recorded */
    private BigDecimal monthlyIncome;

    /** Date of the salary used for income. Null when using the historical average. */
    private LocalDate salaryPaymentDate;

    /** Maximum share of monthly income allocated to debt in the user's country. */
    private int debtToIncomeCeilingPercent;

    /** Average monthly expenses from EXPENSE transactions over the analysis period */
    private BigDecimal monthlyExpenses;

    /** Total monthly debt payments (sum of minimum payments on all liabilities) */
    private BigDecimal monthlyDebtPayments;

    private boolean debtPaymentsComplete;

    /**
     * Debt-to-income ratio as a percentage (0-100+) Formula: (monthlyDebtPayments / monthlyIncome)
     * * 100
     */
    private BigDecimal debtToIncomeRatio;

    /**
     * Recommended maximum additional monthly debt payment user can take on under the applicable
     * debt-to-income ceiling
     */
    private BigDecimal recommendedMaxBorrowing;

    /** Principal financed by the additional monthly payment at the assumed fixed rate. */
    private BigDecimal availableBorrowingCapacity;

    /** Sum of the monthly principal-and-interest installments. */
    private BigDecimal estimatedTotalRepayable;

    /** Illustrative nominal annual interest percentage, excluding insurance and fees. */
    private BigDecimal borrowingRatePercent;

    /** The selected product used the installation fallback instead of a country-specific rate. */
    private boolean borrowingRateFallback;

    /** The personal-loan or mortgage scenario used for the estimate. */
    private LiabilityType borrowingLoanType;

    /** Term of the estimate, or zero when there is no additional repayment capacity. */
    private int borrowingTermYears;

    /**
     * Financial health status based on debt-to-income ratio EXCELLENT: DTI ≤ 20% GOOD: DTI 21-35%
     * FAIR: DTI 36-50% POOR: DTI > 50%
     */
    private String financialHealthStatus;

    /** User's base currency for all monetary values */
    private String currency;

    /** Inclusive days from the first eligible posting through the latest */
    private Integer analysisPeriod;

    /** Calendar months covered by those postings, including intervening empty months. */
    private int analysisMonths;
}
