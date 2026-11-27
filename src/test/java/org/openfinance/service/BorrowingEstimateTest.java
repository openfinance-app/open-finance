package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.io.IOException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.util.Optional;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.openfinance.config.BusinessRulesProperties.DebtToIncome;
import org.openfinance.entity.LiabilityType;
import org.springframework.core.io.ByteArrayResource;
import org.springframework.core.io.ClassPathResource;

class BorrowingEstimateTest {
    private final DebtToIncome rules = new DebtToIncome();

    @Test
    void aCustomFileCanIntroduceAnInterestFreeLocalLoan() throws IOException {
        String json =
                """
                {"CH": {"personal-loan-rate-percent": 0, "mortgage-rate-percent": 1.25}}
                """;
        CountryBorrowingRates catalog =
                new CountryBorrowingRates(
                        new ByteArrayResource(json.getBytes(StandardCharsets.UTF_8)));
        BorrowingEstimate loan =
                BorrowingEstimate.calculate(
                        BigDecimal.TEN, BigDecimal.ONE, rules, catalog.forCountry("CH"));
        assertThat(loan.fallbackRate()).isFalse();
        assertThat(loan.principal()).isEqualByComparingTo(loan.totalRepayable());
    }

    @Test
    void fallbackIsSpecificToTheSelectedLoanType() throws IOException {
        CountryBorrowingRates catalog =
                new CountryBorrowingRates(new ClassPathResource("borrowing-rates-test.json"));
        Optional<CountryBorrowingRates.Rates> dutchRates = catalog.forCountry(" nl ");
        BorrowingEstimate personal =
                BorrowingEstimate.calculate(BigDecimal.TEN, BigDecimal.ONE, rules, dutchRates);
        assertThat(personal.fallbackRate()).isTrue();
        assertThat(personal.annualRatePercent()).isEqualByComparingTo("7.82");
        rules.setBorrowingTermYears(20);
        BorrowingEstimate mortgage =
                BorrowingEstimate.calculate(BigDecimal.TEN, null, rules, dutchRates);
        assertThat(mortgage.fallbackRate()).isFalse();
        assertThat(mortgage.annualRatePercent()).isEqualByComparingTo("3.90");
    }

    @ParameterizedTest
    @CsvSource({"100,3", "400,5", "550,7", "776.68,10", "950,15", "1300,20", "2500,25"})
    void selectsTermByFundedPrincipal(BigDecimal payment, int years) {
        BorrowingEstimate estimate =
                BorrowingEstimate.calculate(payment, BigDecimal.ONE, rules, Optional.empty());
        assertThat(estimate.years()).isEqualTo(years);
        assertThat(estimate.totalRepayable())
                .isEqualByComparingTo(payment.multiply(BigDecimal.valueOf(years * 12)));
        assertThat(estimate.principal()).isPositive().isLessThan(estimate.totalRepayable());
        assertThat(estimate.loanType())
                .isEqualTo(years <= 10 ? LiabilityType.PERSONAL_LOAN : LiabilityType.MORTGAGE);
        assertThat(estimate.annualRatePercent())
                .isEqualByComparingTo(years <= 10 ? "7.82" : "3.62");
    }

    @Test
    void zeroInterestIncludesTheExactUpperBandLimit() {
        rules.setPersonalLoanRatePercent(BigDecimal.ZERO);
        BorrowingEstimate atLimit =
                BorrowingEstimate.calculate(
                        BigDecimal.valueOf(625), BigDecimal.ONE, rules, Optional.empty());
        assertThat(atLimit.years()).isEqualTo(10);
        assertThat(atLimit.principal()).isEqualByComparingTo("75000");
        assertThat(atLimit.totalRepayable()).isEqualByComparingTo(atLimit.principal());
        assertThat(
                        BorrowingEstimate.calculate(
                                        new BigDecimal("625.01"),
                                        BigDecimal.ONE,
                                        rules,
                                        Optional.empty())
                                .years())
                .isEqualTo(15);
    }

    @Test
    void conversionSelectsTheBandAndAmountsStayInThePaymentCurrency() {
        BorrowingEstimate euro =
                BorrowingEstimate.calculate(
                        BigDecimal.TEN, BigDecimal.ONE, rules, Optional.empty());
        BorrowingEstimate foreign =
                BorrowingEstimate.calculate(
                        BigDecimal.valueOf(1000), new BigDecimal("0.01"), rules, Optional.empty());
        assertThat(foreign.years()).isEqualTo(euro.years());
        assertThat(foreign.totalRepayable())
                .isEqualByComparingTo(euro.totalRepayable().movePointRight(2));
        assertThat(foreign.principal())
                .isCloseTo(
                        euro.principal().movePointRight(2),
                        org.assertj.core.api.Assertions.within(
                                new BigDecimal("0.0000000000000001")));
    }

    @Test
    void missingEuroQuoteUsesTenYearsAndExplicitConfigurationTakesPrecedence() {
        assertThat(
                        BorrowingEstimate.calculate(BigDecimal.TEN, null, rules, Optional.empty())
                                .years())
                .isEqualTo(10);
        rules.setBorrowingTermYears(20);
        rules.setMortgageRatePercent(new BigDecimal("4.75"));
        BorrowingEstimate configured =
                BorrowingEstimate.calculate(BigDecimal.TEN, null, rules, Optional.empty());
        assertThat(configured.years()).isEqualTo(20);
        assertThat(configured.annualRatePercent()).isEqualByComparingTo("4.75");
    }
}
