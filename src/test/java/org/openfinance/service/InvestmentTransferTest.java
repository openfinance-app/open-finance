package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.Test;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.InvalidTransactionException;

class InvestmentTransferTest {
    private static final LocalDate DATE = LocalDate.of(2025, 6, 18);
    private final Asset holding =
            Asset.builder().id(1L).type(AssetType.STOCK).accountId(2L).currency("XOF").build();
    private final Transaction debit =
            Transaction.builder()
                    .type(TransactionType.EXPENSE)
                    .date(DATE)
                    .accountId(1L)
                    .amount(new BigDecimal("40.00003"))
                    .currency("EUR")
                    .build();
    private final Transaction receipt =
            Transaction.builder()
                    .type(TransactionType.INCOME)
                    .date(DATE)
                    .accountId(2L)
                    .assetId(1L)
                    .accountAmount(BigDecimal.ZERO)
                    .amount(new BigDecimal("26238.30"))
                    .currency("XOF")
                    .investmentQuantity(new BigDecimal("0.0023853"))
                    .build();

    @Test
    void repeatedCorrectionsUseTheOriginalPriceWithoutAccumulatingRoundingErrors() {
        assertThat(InvestmentTransfer.terms(debit, receipt).exchangeRate())
                .isEqualByComparingTo("655.957");
        correct("15");
        assertThat(receipt.getInvestmentQuantity()).isEqualByComparingTo("0.000894486818181818");
        assertThat(receipt.getInvestmentPrice()).isEqualByComparingTo("11000000");
        String identity = receipt.getInvestmentImportIdentity();
        correct("20");
        assertThat(receipt.getInvestmentQuantity()).isEqualByComparingTo("0.001192649090909091");
        correct("1000");
        assertThat(receipt.getInvestmentQuantity()).isEqualByComparingTo("0.059632454545454545");
        assertThat(receipt.getInvestmentImportIdentity()).isEqualTo(identity);
        correct("15");
        assertThat(receipt.getAmount()).isEqualByComparingTo("9839.355");
        assertThat(receipt.getInvestmentValue()).isEqualByComparingTo("9839.355");
        assertThat(receipt.getInvestmentQuantity()).isEqualByComparingTo("0.000894486818181818");
    }

    @Test
    void usesTheRecordedExchangeRateWhenTheImportedReceiptWasRounded() {
        debit.setAmount(new BigDecimal("15"));
        receipt.setOriginalCurrency("EUR");
        receipt.setOriginalAmount(debit.getAmount());
        receipt.setConversionRate(new BigDecimal("651.543"));
        receipt.setAmount(new BigDecimal("9773.15"));
        receipt.setInvestmentQuantity(new BigDecimal("0.977315"));
        correct("20");
        assertThat(receipt.getAmount()).isEqualByComparingTo("13030.86");
        assertThat(receipt.getInvestmentQuantity()).isEqualByComparingTo("1.303086");
    }

    @Test
    void preservesAnExecutedSpreadInsteadOfApplyingTheCurrencyPeg() {
        debit.setAmount(new BigDecimal("15"));
        receipt.setAmount(new BigDecimal("9750"));
        receipt.setInvestmentQuantity(new BigDecimal("0.975"));
        correct("20");
        assertThat(receipt.getAmount()).isEqualByComparingTo("13000");
        assertThat(receipt.getInvestmentQuantity()).isEqualByComparingTo("1.3");
    }

    @Test
    void aFixedDifferenceBetweenExecutionCostAndUnitsStaysFixedAndCannotConsumeThePurchase() {
        holding.setCurrency("EUR");
        receipt.setCurrency("EUR");
        debit.setAmount(new BigDecimal("100"));
        receipt.setAmount(debit.getAmount());
        receipt.setInvestmentPrice(BigDecimal.TEN);
        receipt.setInvestmentQuantity(new BigDecimal("9"));
        correct("120");
        assertThat(receipt.getInvestmentQuantity()).isEqualByComparingTo("11");
        assertThat(receipt.getInvestmentValue()).isEqualByComparingTo("120");
        assertThatThrownBy(() -> correct("5")).isInstanceOf(InvalidTransactionException.class);
        assertThat(receipt.getAmount()).isEqualByComparingTo("120");
    }

    private void correct(String amount) {
        TransferUpdateRequest request =
                TransferUpdateRequest.builder()
                        .date(DATE)
                        .amount(new BigDecimal(amount))
                        .currency("EUR")
                        .build();
        InvestmentTransfer.reprice(
                debit, receipt, holding, request, InvestmentTransfer.terms(debit, receipt));
        debit.setAmount(request.getAmount());
        TransactionService.retainTransferSourceAmount(receipt, debit);
    }
}
