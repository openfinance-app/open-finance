package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.service.parser.ImportedStatementText;

@ExtendWith(MockitoExtension.class)
@DisplayName("Duplicate matching balances spelling tolerance with payment identity")
class ImportDuplicateMatcherTest {
    @Mock ExchangeRateService exchangeRates;

    @ParameterizedTest
    @CsvSource({
        "Monthly Internet,Monthly Internat,true",
        "Corner shop,Corner shop card 123,true",
        "Rent,Rant,false",
        "Shop A,Shop B,false",
        "'  CORNER   SHOP  ',Corner Shop,true"
    })
    void toleratesMinorPayeeNoiseWithoutCollapsingDistinctMerchants(
            String importedName, String bookedName, boolean duplicate) {
        assertThat(
                        ImportDuplicateMatcher.matches(
                                imported(importedName), booked(bookedName), false, exchangeRates))
                .isEqualTo(duplicate);
    }

    @Test
    void memoOnlyPaymentsStillMatchEarlierBookingsWithMissingPayee() {
        ImportedTransaction row = imported(null);
        row.setMemo("Uber");
        row.useMemoForMissingPayee();
        Transaction existing = booked(null);
        existing.setNotes("Uber");
        assertThat(ImportDuplicateMatcher.matches(row, existing, false, exchangeRates)).isTrue();
        existing.setNotes("Different merchant");
        assertThat(ImportDuplicateMatcher.matches(row, existing, false, exchangeRates)).isFalse();
    }

    @Test
    void csvDescribedSeparatelyFromPayeeMatchesNewAndPreviousBookings() {
        ImportedTransaction row = imported("Uber");
        row.setOriginalPayee("Uber");
        row.setDescription("FACTURE CARTE");
        Transaction existing = booked("FACTURE CARTE");
        existing.setPayee("Different merchant");
        assertThat(ImportDuplicateMatcher.matches(row, existing, false, exchangeRates)).isFalse();
        existing.setPayee("Uber");
        assertThat(ImportDuplicateMatcher.matches(row, existing, false, exchangeRates)).isTrue();
        existing.setDescription("Uber");
        assertThat(ImportDuplicateMatcher.matches(row, existing, false, exchangeRates)).isTrue();
    }

    @ParameterizedTest
    @CsvSource({"CENTRE,true", "NORD,false"})
    void equalPriceAndCardHeadingDoNotHideDifferentMerchants(String location, boolean duplicate) {
        String purchase = "DU 020126 GARAGE CENTRE CARTE 1234XXXXXXXX5678 FRA";
        ImportedTransaction row = imported("FACTURE CARTE " + purchase + " 12,50EUR");
        ImportedStatementText.normalize(row);
        Transaction existing = booked("FACTURE CARTE");
        existing.setPayee("FACTURE CARTE");
        String notes = "DU 020126 GARAGE  " + location + " CARTE 1234XXXXXXXX5678 FRA";
        existing.setNotes(notes);
        assertThat(ImportDuplicateMatcher.matches(row, existing, false, exchangeRates))
                .isEqualTo(duplicate);
        existing.setDescription("FACTURE CARTE " + notes + " 12,50EUR");
        existing.setNotes(null);
        assertThat(ImportDuplicateMatcher.matches(row, existing, false, exchangeRates))
                .isEqualTo(duplicate);
    }

    @Test
    void bankReferencesOverrideFuzzyPayeeSimilarity() {
        ImportedTransaction imported = imported("Shop");
        imported.setReferenceNumber("bank-1");
        Transaction booked = booked("Shop");
        booked.setExternalReference("bank-2");
        assertThat(ImportDuplicateMatcher.matches(imported, booked, true, exchangeRates)).isFalse();
        booked.setExternalReference("bank-1");
        booked.setDescription("Other bank wording");
        assertThat(ImportDuplicateMatcher.matches(imported, booked, true, exchangeRates)).isTrue();
    }

    @Test
    void cannotMatchWhenOnlyOnePayeeIsMissingOrTheMovementIsATransfer() {
        assertThat(
                        ImportDuplicateMatcher.matches(
                                imported(null), booked("Known"), false, exchangeRates))
                .isFalse();
        assertThat(
                        ImportDuplicateMatcher.matches(
                                imported(null), booked(null), false, exchangeRates))
                .isTrue();
        Transaction transfer = booked("Shop");
        transfer.setType(TransactionType.TRANSFER);
        assertThat(ImportDuplicateMatcher.matches(imported("Shop"), transfer, false, exchangeRates))
                .isFalse();
    }

    @Test
    void missingHistoricalExchangeRateCannotCreateAForeignCurrencyDuplicate() {
        ImportedTransaction imported = imported("Shop");
        imported.setCurrency("USD");
        when(exchangeRates.convert(any(), any(), any(), any()))
                .thenThrow(new IllegalStateException("Missing historical rate"));
        assertThat(ImportDuplicateMatcher.matches(imported, booked("Shop"), false, exchangeRates))
                .isFalse();
    }

    private ImportedTransaction imported(String payee) {
        return ImportedTransaction.builder()
                .amount(new BigDecimal("-12.50"))
                .currency("EUR")
                .transactionDate(LocalDate.of(2026, 1, 2))
                .payee(payee)
                .build();
    }

    private Transaction booked(String payee) {
        return Transaction.builder()
                .amount(new BigDecimal("12.50"))
                .currency("EUR")
                .type(TransactionType.EXPENSE)
                .date(LocalDate.of(2026, 1, 2))
                .description(payee)
                .build();
    }
}
