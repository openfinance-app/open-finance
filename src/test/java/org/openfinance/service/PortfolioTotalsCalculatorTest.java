package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.util.List;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.openfinance.dto.AccountResponse;
import org.openfinance.dto.AssetResponse;
import org.openfinance.dto.LiabilityResponse;
import org.openfinance.dto.PortfolioTotals;
import org.openfinance.dto.RealEstatePropertyResponse;
import org.openfinance.entity.AcquisitionType;

@DisplayName("Complete portfolio totals preserve exact conversions and ownership rules")
class PortfolioTotalsCalculatorTest {
    @Test
    void accountSubtotalsKeepNativeAmountsEvenIfOnlyOneRateIsMissing() {
        AccountResponse nativeAccount =
                AccountResponse.builder()
                        .currency("EUR")
                        .balance(new BigDecimal("9007199254740993.99"))
                        .build();
        AccountResponse converted =
                AccountResponse.builder()
                        .currency("USD")
                        .balance(new BigDecimal("5.01"))
                        .baseCurrency("EUR")
                        .isConverted(true)
                        .balanceInBaseCurrency(new BigDecimal("4.51"))
                        .build();
        PortfolioTotals.Accounts totals =
                PortfolioTotalsCalculator.accounts(List.of(nativeAccount, converted), "EUR");
        assertThat(totals.totalBalance()).isEqualByComparingTo("9007199254740998.50");
        assertThat(totals.byCurrency().get("USD").baseCurrencyTotal()).isEqualByComparingTo("4.51");
        AccountResponse missing =
                AccountResponse.builder()
                        .currency("USD")
                        .balance(BigDecimal.TEN)
                        .isConverted(false)
                        .build();
        PortfolioTotals.Accounts partial =
                PortfolioTotalsCalculator.accounts(
                        List.of(missing, nativeAccount, converted), "EUR");
        assertThat(partial.totalBalance()).isNull();
        assertThat(partial.byCurrency().get("USD").nativeTotal()).isEqualByComparingTo("15.01");
        assertThat(partial.byCurrency().get("USD").baseCurrencyTotal()).isNull();
    }

    @Test
    void assetsSkipPlannedPositionsAndSeparateUnknownGiftBasisAndMissingRates() {
        AssetResponse purchased =
                AssetResponse.builder()
                        .name("Holding")
                        .currency("USD")
                        .baseCurrency("EUR")
                        .isConverted(true)
                        .exchangeRate(new BigDecimal("0.8"))
                        .totalValue(new BigDecimal("110.05"))
                        .totalCost(new BigDecimal("100"))
                        .performanceBasis(new BigDecimal("100"))
                        .gainPercentage(new BigDecimal("0.1005"))
                        .build();
        AssetResponse gift =
                AssetResponse.builder()
                        .currency("EUR")
                        .isPhysical(true)
                        .conditionAdjustedValue(BigDecimal.TEN)
                        .acquisitionType(AcquisitionType.GIFT)
                        .build();
        AssetResponse missing =
                AssetResponse.builder().currency("JPY").totalValue(BigDecimal.TEN).build();
        AssetResponse planned =
                AssetResponse.builder()
                        .currency("EUR")
                        .acquisitionType(AcquisitionType.PLANNED)
                        .totalValue(BigDecimal.TEN)
                        .build();
        PortfolioTotals.Assets totals =
                PortfolioTotalsCalculator.assets(List.of(purchased, gift, missing, planned), "EUR");
        assertThat(totals.totalValue()).isEqualByComparingTo("98.04");
        assertThat(totals.totalGain()).isEqualByComparingTo("8.04");
        assertThat(totals.totalCost()).isEqualByComparingTo("80");
        assertThat(totals.gainPct()).isEqualByComparingTo("10.05");
        assertThat(totals.bestName()).isEqualTo("Holding");
        assertThat(totals.excludedFromPerformance()).isEqualTo(1);
        assertThat(totals.missingCurrencies()).containsExactly("JPY");
        assertThat(totals.assetCount()).isEqualTo(3);
    }

    @Test
    void priceRefreshCountsOnlyEligibleQuotesAcrossAllPages() {
        LocalDateTime recent = LocalDateTime.now().minusMinutes(5);
        List<AssetResponse> assets =
                List.of(
                        AssetResponse.builder()
                                .currency("EUR")
                                .symbol("ONE")
                                .lastUpdated(recent)
                                .build(),
                        AssetResponse.builder()
                                .currency("EUR")
                                .symbol("TWO")
                                .lastUpdated(recent.minusDays(2))
                                .build(),
                        AssetResponse.builder().currency("EUR").symbol("THREE").build(),
                        AssetResponse.builder()
                                .currency("EUR")
                                .symbol("FOUR")
                                .isPhysical(true)
                                .build(),
                        AssetResponse.builder()
                                .currency("EUR")
                                .symbol("FIVE")
                                .acquisitionType(AcquisitionType.PLANNED)
                                .build(),
                        AssetResponse.builder().currency("EUR").symbol(" ").build());
        assertThat(PortfolioTotalsCalculator.assets(assets, "EUR").priceUpdates())
                .isEqualTo(new PortfolioTotals.PriceUpdates(3, 2, recent));
    }

    @Test
    void propertyEquityUsesAllocatedDebtAndTheConvertedValuation() {
        RealEstatePropertyResponse property =
                RealEstatePropertyResponse.builder()
                        .currency("USD")
                        .baseCurrency("EUR")
                        .valueInBaseCurrency(new BigDecimal("100.01"))
                        .isConverted(true)
                        .exchangeRate(new BigDecimal("0.8"))
                        .allocatedDebt(new BigDecimal("50.25"))
                        .rentalIncome(new BigDecimal("3.3"))
                        .build();
        RealEstatePropertyResponse missing =
                RealEstatePropertyResponse.builder()
                        .currency("JPY")
                        .currentValue(BigDecimal.TEN)
                        .build();
        RealEstatePropertyResponse planned =
                RealEstatePropertyResponse.builder()
                        .currency("EUR")
                        .currentValue(BigDecimal.TEN)
                        .acquisitionType(AcquisitionType.PLANNED)
                        .build();
        PortfolioTotals.Properties totals =
                PortfolioTotalsCalculator.properties(List.of(property, missing, planned), "EUR");
        assertThat(totals.totalEquity()).isEqualByComparingTo("59.81");
        assertThat(totals.totalMortgageDebt()).isEqualByComparingTo("40.2");
        assertThat(totals.totalRentalIncome()).isEqualByComparingTo("2.64");
        assertThat(totals.excludedCount()).isEqualTo(1);
    }

    @Test
    void zeroValuationStillCountsAllocatedDebtAndWrongCurrencyConversionsAreExcluded() {
        RealEstatePropertyResponse zero =
                RealEstatePropertyResponse.builder()
                        .currency("EUR")
                        .currentValue(BigDecimal.ZERO)
                        .allocatedDebt(new BigDecimal("125000.02"))
                        .build();
        RealEstatePropertyResponse negative =
                RealEstatePropertyResponse.builder()
                        .currency("EUR")
                        .currentValue(new BigDecimal("120000.01"))
                        .allocatedDebt(new BigDecimal("220000.10"))
                        .build();
        RealEstatePropertyResponse stale =
                RealEstatePropertyResponse.builder()
                        .currency("USD")
                        .baseCurrency("GBP")
                        .isConverted(true)
                        .exchangeRate(new BigDecimal("0.8"))
                        .valueInBaseCurrency(new BigDecimal("200000"))
                        .allocatedDebt(new BigDecimal("1000.20"))
                        .build();
        PortfolioTotals.Properties totals =
                PortfolioTotalsCalculator.properties(List.of(zero, negative, stale), "EUR");
        assertThat(totals.count()).isEqualTo(3);
        assertThat(totals.totalValue()).isEqualByComparingTo("120000.01");
        assertThat(totals.totalMortgageDebt()).isEqualByComparingTo("345000.12");
        assertThat(totals.totalEquity()).isEqualByComparingTo("-225000.11");
        assertThat(totals.excludedCount()).isOne();
    }

    @Test
    void debtPreservesExactPrincipalAndIgnoresInvalidRatesWithoutInventingInterest() {
        BigDecimal large = new BigDecimal("9007199254740992.01");
        LiabilityResponse domestic =
                LiabilityResponse.builder()
                        .currency("EUR")
                        .principal(large)
                        .currentBalance(large)
                        .interestRate(BigDecimal.ZERO)
                        .effectiveMonthlyPayment(new BigDecimal("0.01"))
                        .build();
        LiabilityResponse converted =
                LiabilityResponse.builder()
                        .currency("USD")
                        .principal(new BigDecimal("0.06"))
                        .currentBalance(new BigDecimal("0.02"))
                        .isConverted(true)
                        .baseCurrency("EUR")
                        .exchangeRate(new BigDecimal("0.5"))
                        .effectiveMonthlyPayment(new BigDecimal("0.01"))
                        .build();
        LiabilityResponse missing =
                LiabilityResponse.builder()
                        .currency("GBP")
                        .principal(BigDecimal.ONE)
                        .currentBalance(BigDecimal.ONE)
                        .baseCurrency("EUR")
                        .isConverted(true)
                        .exchangeRate(BigDecimal.ZERO)
                        .balanceInBaseCurrency(BigDecimal.ONE)
                        .interestRate(BigDecimal.ONE)
                        .build();
        PortfolioTotals.Liabilities totals =
                PortfolioTotalsCalculator.liabilities(List.of(domestic, converted, missing), "EUR");
        assertThat(totals.totalBalance()).isEqualByComparingTo("9007199254740992.02");
        assertThat(totals.totalPrincipal()).isEqualByComparingTo("9007199254740992.04");
        assertThat(totals.totalMinimumPayment()).isEqualByComparingTo("0.015");
        assertThat(totals.weightedAverageRate()).isNull();
        assertThat(totals.interestBearingCount()).isZero();
        assertThat(totals.missingPayments()).isZero();
        assertThat(totals.excludedCurrencies()).containsExactly("GBP");
    }

    @Test
    void debtUsesEffectivePaymentsAndConvertedBalanceWeights() {
        LiabilityResponse loan =
                LiabilityResponse.builder()
                        .currency("USD")
                        .isConverted(true)
                        .baseCurrency("EUR")
                        .exchangeRate(new BigDecimal("0.8"))
                        .balanceInBaseCurrency(new BigDecimal("80"))
                        .currentBalance(new BigDecimal("100"))
                        .principal(new BigDecimal("125"))
                        .interestRate(new BigDecimal("4"))
                        .effectiveMonthlyPayment(new BigDecimal("10.25"))
                        .build();
        LiabilityResponse domestic =
                LiabilityResponse.builder()
                        .currency("EUR")
                        .currentBalance(new BigDecimal("20"))
                        .principal(new BigDecimal("50"))
                        .interestRate(BigDecimal.TWO)
                        .build();
        LiabilityResponse paid =
                LiabilityResponse.builder()
                        .currency("EUR")
                        .currentBalance(BigDecimal.ZERO)
                        .principal(BigDecimal.ONE)
                        .interestRate(BigDecimal.TEN)
                        .effectiveMonthlyPayment(BigDecimal.TEN)
                        .build();
        LiabilityResponse missing =
                LiabilityResponse.builder()
                        .currency("JPY")
                        .currentBalance(BigDecimal.ONE)
                        .principal(BigDecimal.TEN)
                        .build();
        PortfolioTotals.Liabilities totals =
                PortfolioTotalsCalculator.liabilities(
                        List.of(loan, domestic, paid, missing), "EUR");
        assertThat(totals.totalBalance()).isEqualByComparingTo("100");
        assertThat(totals.totalPrincipal()).isEqualByComparingTo("151");
        assertThat(totals.weightedAverageRate()).isEqualByComparingTo("3.6");
        assertThat(totals.interestBearingCount()).isEqualTo(2);
        assertThat(totals.totalMinimumPayment()).isEqualByComparingTo("8.2");
        assertThat(totals.missingPayments()).isEqualTo(1);
        assertThat(totals.excludedCurrencies()).containsExactly("JPY");
    }
}
