package org.openfinance.service;

import java.math.BigDecimal;
import java.math.MathContext;
import java.util.List;
import java.util.Optional;
import org.openfinance.config.BusinessRulesProperties.DebtToIncome;
import org.openfinance.entity.LiabilityType;
import org.openfinance.util.MoneyPrecision;

/** Present value of level end-of-month payments under the dashboard's illustrative loan terms. */
record BorrowingEstimate(
        BigDecimal principal,
        BigDecimal totalRepayable,
        int years,
        BigDecimal annualRatePercent,
        LiabilityType loanType,
        boolean fallbackRate) {
    private record Term(int years, int maxPrincipalEur) {}

    // OF planning bands. Try the shortest term first, testing the principal it actually finances.
    private static final List<Term> TERMS =
            List.of(
                    new Term(3, 10_000),
                    new Term(5, 25_000),
                    new Term(7, 50_000),
                    new Term(10, 75_000),
                    new Term(15, 150_000),
                    new Term(20, 300_000));
    private static final int PERSONAL_LOAN_MAX_YEARS = 10;

    static BorrowingEstimate calculate(
            BigDecimal payment,
            BigDecimal eurosPerCurrencyUnit,
            DebtToIncome rules,
            Optional<CountryBorrowingRates.Rates> countryRates) {
        if (payment.signum() == 0) {
            return new BorrowingEstimate(BigDecimal.ZERO, BigDecimal.ZERO, 0, null, null, false);
        }
        if (rules.getBorrowingTermYears() != null) {
            return forTerm(payment, rules.getBorrowingTermYears(), rules, countryRates);
        }
        if (eurosPerCurrencyUnit == null) {
            return forTerm(payment, PERSONAL_LOAN_MAX_YEARS, rules, countryRates);
        }
        for (Term term : TERMS) {
            BorrowingEstimate candidate = forTerm(payment, term.years(), rules, countryRates);
            BigDecimal principalEur = candidate.principal().multiply(eurosPerCurrencyUnit);
            if (principalEur.compareTo(BigDecimal.valueOf(term.maxPrincipalEur())) <= 0) {
                return candidate;
            }
        }
        return forTerm(payment, 25, rules, countryRates);
    }

    private static BorrowingEstimate forTerm(
            BigDecimal payment,
            int years,
            DebtToIncome rules,
            Optional<CountryBorrowingRates.Rates> countryRates) {
        boolean mortgage = years > PERSONAL_LOAN_MAX_YEARS;
        Optional<BigDecimal> localRate =
                countryRates.map(rates -> mortgage ? rates.mortgage() : rates.personalLoan());
        BigDecimal rate =
                localRate.orElse(
                        mortgage
                                ? rules.getMortgageRatePercent()
                                : rules.getPersonalLoanRatePercent());
        int months = years * 12;
        BigDecimal total = payment.multiply(BigDecimal.valueOf(months));
        BigDecimal principal = total;
        if (rate.signum() > 0) {
            MathContext precision = MoneyPrecision.CALCULATION_CONTEXT;
            BigDecimal monthlyRate = rate.divide(BigDecimal.valueOf(1200), precision);
            BigDecimal discount = BigDecimal.ONE.add(monthlyRate).pow(-months, precision);
            principal =
                    payment.multiply(BigDecimal.ONE.subtract(discount))
                            .divide(monthlyRate, precision);
        }
        return new BorrowingEstimate(
                MoneyPrecision.calculated(principal),
                total,
                years,
                rate,
                mortgage ? LiabilityType.MORTGAGE : LiabilityType.PERSONAL_LOAN,
                localRate.isEmpty());
    }
}
