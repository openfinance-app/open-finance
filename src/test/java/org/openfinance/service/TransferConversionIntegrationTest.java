package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.math.MathContext;
import java.time.LocalDate;
import java.util.HashMap;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.Test;
import org.openfinance.entity.ExchangeRate;
import org.openfinance.repository.ExchangeRateRepository;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.cache.CacheManager;

/** Exercises both persisted legs through the authenticated transfer API. */
class TransferConversionIntegrationTest extends AuditApiTestSupport {
    @Autowired private ExchangeRateRepository rates;
    @Autowired private CacheManager caches;
    private final Map<RateKey, BigDecimal> previousRates = new HashMap<>();

    private record RateKey(String base, String target, LocalDate date) {}

    @AfterEach
    void restoreRates() {
        previousRates.forEach(
                (key, previous) -> {
                    ExchangeRate row =
                            rates.findByBaseCurrencyAndTargetCurrencyAndRateDate(
                                            key.base(), key.target(), key.date())
                                    .orElseThrow();
                    if (previous == null) rates.delete(row);
                    else {
                        row.setRate(previous);
                        rates.saveAndFlush(row);
                    }
                });
        caches.getCache("exchangeRates").clear();
    }

    @Test
    void preservesBothBookingsOnMetadataEditAndUsesRecordedRateForAmountEdit() throws Exception {
        setRate(START, "0.8");
        setRate(LocalDate.now(), "0.8");
        long source = account(owner);
        long destination = dollarAccount();
        Map<String, Object> creation =
                data(
                        "accountId",
                        source,
                        "toAccountId",
                        destination,
                        "type",
                        "TRANSFER",
                        "amount",
                        "100",
                        "currency",
                        "EUR",
                        "date",
                        START.toString());
        JsonNode debit = json("POST", "/transactions/transfer", creation, owner, 201);
        money(debit, "transferAmount", "125");
        JsonNode credit = credit(destination);
        money(credit, "amount", "125");
        money(credit, "originalAmount", "100");
        assertThat(credit.path("originalCurrency").asText()).isEqualTo("EUR");
        money(credit, "conversionRate", "1.25");
        money(credit, "amountInBaseCurrency", "100");

        setRate(START, "0.5");
        Map<String, Object> edit =
                data(
                        "fromAccountId",
                        source,
                        "toAccountId",
                        destination,
                        "amount",
                        "100",
                        "currency",
                        "EUR",
                        "date",
                        START.toString(),
                        "description",
                        "Metadata only",
                        "isReconciled",
                        true);
        String path = "/transactions/transfers/" + debit.path("transferId").asText();
        json("PUT", path, edit, owner, 200);
        money(credit(destination), "amount", "125");
        money(json("GET", "/accounts/" + source, null, owner, 200), "ownBalance", "900");
        money(json("GET", "/accounts/" + destination, null, owner, 200), "ownBalance", "125");

        edit.put("amount", "120");
        json("PUT", path, edit, owner, 200);
        money(credit(destination), "amount", "150");
        money(credit(destination), "originalAmount", "120");
        money(credit(destination), "conversionRate", "1.25");
        money(json("GET", "/accounts/" + source, null, owner, 200), "ownBalance", "880");

        setRate(START.plusDays(1), "0.4");
        edit.put("date", START.plusDays(1).toString());
        json("PUT", path, edit, owner, 200);
        money(credit(destination), "amount", "300");
        money(credit(destination), "originalAmount", "120");
        money(credit(destination), "conversionRate", "2.5");
        money(json("GET", "/accounts/" + destination, null, owner, 200), "ownBalance", "300");
        setRate(START.plusDays(2), "0.8");
        edit.put("receiptDate", START.plusDays(2).toString());
        json("PUT", path, edit, owner, 200);
        assertThat(credit(destination).path("date").asText())
                .isEqualTo(START.plusDays(2).toString());
        money(credit(destination), "amount", "300");
        money(credit(destination), "conversionRate", "2.5");
        json("DELETE", "/transactions/" + debit.path("id").asLong(), null, owner, 204);
        money(json("GET", "/accounts/" + source, null, owner, 200), "ownBalance", "1000");
        money(json("GET", "/accounts/" + destination, null, owner, 200), "ownBalance", "0");
    }

    @Test
    void convertedTransferInputsSurviveEditingAndInvalidMetadataIsRejected() throws Exception {
        setRate(START, "0.8");
        setRate(LocalDate.now(), "0.8");
        long source = account(owner);
        long destination = dollarAccount();
        JsonNode debit =
                json(
                        "POST",
                        "/transactions/transfer",
                        data(
                                "accountId",
                                source,
                                "toAccountId",
                                destination,
                                "type",
                                "TRANSFER",
                                "amount",
                                "80",
                                "currency",
                                "EUR",
                                "date",
                                START.toString(),
                                "originalAmount",
                                "100",
                                "originalCurrency",
                                "USD",
                                "conversionRate",
                                "0.8"),
                        owner,
                        201);
        money(credit(destination), "amount", "100");
        Map<String, Object> edit =
                data(
                        "fromAccountId",
                        source,
                        "toAccountId",
                        destination,
                        "amount",
                        "88",
                        "currency",
                        "EUR",
                        "date",
                        START.toString(),
                        "originalAmount",
                        "110",
                        "originalCurrency",
                        "USD",
                        "conversionRate",
                        "0.8");
        String path = "/transactions/transfers/" + debit.path("transferId").asText();
        JsonNode updated = json("PUT", path, edit, owner, 200);
        money(updated, "originalAmount", "110");
        money(credit(destination), "amount", "110");
        money(credit(destination), "originalAmount", "110");
        money(credit(destination), "conversionRate", "1");
        edit.put("originalAmount", "999");
        json("PUT", path, edit, owner, 400);
        money(credit(destination), "amount", "110");
        money(json("GET", "/accounts/" + source, null, owner, 200), "ownBalance", "912");
        edit.remove("conversionRate");
        json("PUT", path, edit, owner, 400);
    }

    @Test
    void changingTheLabelDuringConversionDoesNotRepriceTheOriginalStatement() throws Exception {
        setRate(START, "0.8");
        setRate(LocalDate.now(), "0.8");
        long euros = account(owner);
        long dollars = dollarAccount();
        Map<String, Object> debit = movement(euros, 100, START);
        debit.put("currency", "USD");
        long id = json("POST", "/transactions", debit, owner, 201).path("id").asLong();
        money(json("GET", "/accounts/" + euros, null, owner, 200), "ownBalance", "920");
        setRate(START, "0.5");
        debit.put("notes", "Statement received");
        json("PUT", "/transactions/" + id, debit, owner, 200);
        money(json("GET", "/accounts/" + euros, null, owner, 200), "ownBalance", "920");
        debit.put("description", "Dollar savings");
        Map<String, Object> request =
                data(
                        "otherAccountId",
                        dollars,
                        "otherCurrency",
                        "USD",
                        "updatedAt",
                        credit(euros).path("updatedAt").asText(),
                        "changes",
                        debit);
        json("POST", "/transactions/" + id + "/convert-to-transfer", request, owner, 200);
        money(json("GET", "/accounts/" + euros, null, owner, 200), "ownBalance", "920");
        money(json("GET", "/accounts/" + dollars, null, owner, 200), "ownBalance", "100");
        assertThat(credit(euros).path("description").asText()).isEqualTo("Dollar savings");
        assertThat(credit(dollars).path("description").asText()).isEqualTo("Dollar savings");
    }

    @Test
    void convertsSingleEntriesAtRecordedAmountsInEitherDirection() throws Exception {
        setRate(START, "0.8");
        setRate(LocalDate.now(), "0.8");
        long euros = account(owner);
        long dollars = dollarAccount();
        Map<String, Object> debit = movement(euros, 80, START);
        debit.putAll(
                data(
                        "originalAmount",
                        "110",
                        "originalCurrency",
                        "USD",
                        "conversionRate",
                        "0.727272727272727273"));
        long id = json("POST", "/transactions", debit, owner, 201).path("id").asLong();
        String path = "/transactions/" + id + "/convert-to-transfer";
        Map<String, Object> request =
                data(
                        "otherAccountId",
                        dollars,
                        "otherCurrency",
                        "USD",
                        "updatedAt",
                        credit(euros).path("updatedAt").asText());
        JsonNode paired = json("POST", path, request, owner, 200);
        money(paired, "amount", "80");
        money(paired, "originalAmount", "110");
        money(paired, "transferAmount", "110");
        money(credit(dollars), "amount", "110");
        money(json("GET", "/accounts/" + euros, null, owner, 200), "ownBalance", "920");
        json("DELETE", "/transactions/" + id, null, owner, 204);

        Map<String, Object> income = movement(euros, 80, START);
        income.put("type", "INCOME");
        long incomingId = json("POST", "/transactions", income, owner, 201).path("id").asLong();
        path = "/transactions/" + incomingId + "/convert-to-transfer";
        request.put("updatedAt", credit(euros).path("updatedAt").asText());
        json("POST", path, request, owner, 400);
        request.put("otherAmount", "0");
        json("POST", path, request, owner, 400);
        request.put("otherAmount", "105.25");
        JsonNode converted = json("POST", path, request, owner, 200);
        money(converted, "amount", "80");
        money(converted, "transferAmount", "105.25");
        money(credit(dollars), "amount", "105.25");
        money(json("GET", "/accounts/" + euros, null, owner, 200), "ownBalance", "1080");
        money(json("GET", "/accounts/" + dollars, null, owner, 200), "ownBalance", "-105.25");
    }

    private JsonNode credit(long accountId) throws Exception {
        JsonNode page =
                json("GET", "/transactions/search?accountId=" + accountId, null, owner, 200);
        assertThat(page.path("content")).hasSize(1);
        return page.path("content").get(0);
    }

    private long dollarAccount() throws Exception {
        return json(
                        "POST",
                        "/accounts",
                        data(
                                "name",
                                "Dollars",
                                "type",
                                "CHECKING",
                                "currency",
                                "USD",
                                "initialBalance",
                                "0",
                                "openingDate",
                                START.toString()),
                        owner,
                        201)
                .path("id")
                .asLong();
    }

    private void setRate(LocalDate date, String value) {
        BigDecimal rate = new BigDecimal(value);
        // Direct quotes take precedence over inverse quotes left by other integration tests.
        setRate(new RateKey("USD", "EUR", date), rate);
        setRate(
                new RateKey("EUR", "USD", date),
                BigDecimal.ONE.divide(rate, MathContext.DECIMAL128));
        caches.getCache("exchangeRates").clear();
    }

    private void setRate(RateKey key, BigDecimal value) {
        if (!previousRates.containsKey(key)) {
            previousRates.put(
                    key,
                    rates.findByBaseCurrencyAndTargetCurrencyAndRateDate(
                                    key.base(), key.target(), key.date())
                            .map(ExchangeRate::getRate)
                            .orElse(null));
        }
        ExchangeRate rate =
                rates.findByBaseCurrencyAndTargetCurrencyAndRateDate(
                                key.base(), key.target(), key.date())
                        .orElse(
                                ExchangeRate.builder()
                                        .baseCurrency(key.base())
                                        .targetCurrency(key.target())
                                        .rateDate(key.date())
                                        .source("transfer-regression")
                                        .build());
        rate.setRate(value);
        rates.saveAndFlush(rate);
    }
}
