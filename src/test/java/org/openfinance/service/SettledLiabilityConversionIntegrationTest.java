package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

// Compare the saved snapshots without a scheduled writer running during the test.
@TestPropertySource(
        properties = {
            "application.import.skrooge-json-enabled=true",
            "application.scheduled.net-worth-snapshot.mode=STARTUP_ONLY"
        })
class SettledLiabilityConversionIntegrationTest extends AuditApiTestSupport {
    private static final String CONVERSION = "/liabilities/conversion";
    private long bank;
    private long source;
    private long interest;

    @BeforeEach
    void setUpLoan() throws Exception {
        jdbc.update("UPDATE users SET base_currency = 'EUR' WHERE id = ?", owner.id());
        bank = account(owner);
        source = imported("OTHER");
        interest =
                json("POST", "/categories", data("name", "Intérêts du prêt"), owner, 201)
                        .path("id")
                        .asLong();
    }

    @Test
    void convertsPaidLoanWithoutRepostingTransfersOrCountingAnInterestCreditAsCash()
            throws Exception {
        JsonNode first = settle();
        JsonNode candidate = candidate();
        money(candidate, "outstandingBalance", "0");
        assertThat(candidate.path("transactionCount").asInt()).isEqualTo(4);
        JsonNode settled = candidate.path("settlement");
        money(settled, "fundedPrincipal", "800");
        money(settled, "totalPaid", "835.29");
        money(settled, "interestPaid", "35.29");
        money(settled, "interestCredit", "10");
        assertThat(settled.path("paidOffDate").asText()).isEqualTo(START.plusDays(60).toString());
        assertThat(settled.path("repayments")).hasSize(2);
        JsonNode bankEntry = verifyBankEntry(first, settled.path("repayments").get(0));
        JsonNode before = history(START, LocalDate.now());
        List<Map<String, Object>> saved = savedNetWorth();
        JsonNode cashFlow = get("/transactions/summary");
        Map<String, Object> request = request(candidate);
        JsonNode converted = json("POST", CONVERSION, request, owner, 201);
        assertThat(savedNetWorth()).isNotEmpty().isEqualTo(saved);
        long id = converted.path("id").asLong();
        assertThat(converted.path("fundingStatus").asText()).isEqualTo("PAID");
        assertThat(converted.path("convertedFromAccountId").asLong()).isEqualTo(source);
        money(converted, "fundedAmount", "800");
        money(converted, "principalPaid", "800");
        money(converted, "currentBalance", "0");
        String path = "/liabilities/" + id;
        assertPaidHistory(path, first);
        assertThat(get("/transactions/" + first.path("id").asLong())).isEqualTo(first);
        assertThat(get("/transactions/" + bankEntry.path("id").asLong())).isEqualTo(bankEntry);
        assertThat(get("/transactions/summary")).isEqualTo(cashFlow);
        assertThat(history(START, LocalDate.now())).isEqualTo(before);
        money(get("/accounts/" + bank), "ownBalance", "964.71");
        money(get("/accounts/" + source), "ownBalance", "0");
        assertThat(get(CONVERSION + "/candidates")).isEmpty();
        assertThat(json("POST", CONVERSION, request, owner, 201).path("id").asLong()).isEqualTo(id);
        long action =
                jdbc.queryForObject(
                        "SELECT MAX(id) FROM operation_history WHERE user_id = ?",
                        Long.class,
                        owner.id());
        json("POST", "/history/" + action + "/undo", null, owner, 200);
        assertThat(candidate().path("settlement")).isEqualTo(settled);
        assertThat(get("/accounts/" + source).path("isActive").asBoolean()).isFalse();
        json("POST", "/history/" + action + "/redo", null, owner, 200);
        assertPaidHistory(path, first);
        assertThat(history(START, LocalDate.now())).isEqualTo(before);
    }

    private JsonNode verifyBankEntry(JsonNode statement, JsonNode payment) throws Exception {
        assertThat(payment.path("transactionId")).isEqualTo(statement.path("id"));
        long debit = payment.path("transferTransactionId").asLong();
        assertThat(statement.path("splits"))
                .anyMatch(split -> split.path("transferTransactionId").asLong() == debit);
        JsonNode entry = get("/transactions/" + debit);
        assertThat(entry.path("type").asText()).isEqualTo("EXPENSE");
        assertThat(entry.path("accountId").asLong()).isEqualTo(bank);
        assertThat(entry.path("toAccountId").asLong()).isEqualTo(source);
        assertThat(entry.path("date")).isEqualTo(payment.path("date"));
        money(payment, "principal", "399.55");
        money(payment, "interest", "26.34");
        money(payment, "amount", "425.89");
        money(entry, "amount", "425.89");
        return entry;
    }

    @Test
    void clearingTheAdjustmentCategoryCannotCreateAnExtraBankPayment() throws Exception {
        JsonNode first = settle();
        long id = json("POST", CONVERSION, request(candidate()), owner, 201).path("id").asLong();
        String path = "/liabilities/" + id;
        long credit = get(path + "/transactions").get(0).path("id").asLong();
        json(
                "PATCH",
                "/transactions/" + credit + "/metadata",
                data("categoryId", null),
                owner,
                200);
        assertPaidHistory(path, first);
    }

    @Test
    void requiresAClosedLoanWithDebtHistoryAndPairedTransfers() throws Exception {
        long savings = imported("SAVINGS");
        transfer(savings, bank, 800, START);
        transfer(bank, savings, 800, START.plusDays(60));
        close(savings);
        assertThat(get(CONVERSION + "/candidates")).isEmpty();
        transfer(source, bank, 800, START);
        transfer(bank, source, 800, START.plusDays(60));
        assertThat(get(CONVERSION + "/candidates")).isEmpty();
        close(source);
        JsonNode reviewed = candidate();
        money(reviewed.path("settlement"), "interestPaid", "0");
        assertThat(reviewed.path("settlement").path("repayments")).hasSize(1);
        long id = json("POST", CONVERSION, request(reviewed), owner, 201).path("id").asLong();
        JsonNode payments = get("/liabilities/" + id + "/amortization/history");
        assertThat(payments).hasSize(1);
        money(payments.get(0), "paymentAmount", "800");
        money(payments.get(0), "remainingBalance", "0");
    }

    @Test
    void excludesClosedEmptyAccounts() throws Exception {
        close(source);
        assertThat(get(CONVERSION + "/candidates")).isEmpty();
    }

    @Test
    void doesNotInferInterestFromUnrelatedExpensesOrClosingCredits() throws Exception {
        JsonNode first = settle();
        long other =
                json("POST", "/categories", data("name", "Groceries"), owner, 201)
                        .path("id")
                        .asLong();
        jdbc.update(
                "UPDATE transactions SET category_id = ? WHERE account_id = ? AND category_id = ?",
                other,
                source,
                interest);
        assertThat(get(CONVERSION + "/candidates")).isEmpty();
        jdbc.update(
                "UPDATE transactions SET category_id = ? WHERE account_id = ? AND category_id = ?",
                interest,
                source,
                other);
        candidate();
        jdbc.update(
                "UPDATE transaction_splits SET category_id = ? WHERE transaction_id = ? AND category_id = ?",
                other,
                first.path("id").asLong(),
                interest);
        assertThat(get(CONVERSION + "/candidates")).isEmpty();
    }

    @Test
    void verifiesTheBankSideAgainAndRejectsDuplicateOrChangedFunding() throws Exception {
        settle();
        JsonNode reviewed = candidate();
        JsonNode payment = reviewed.path("settlement").path("repayments").get(0);
        long debit = payment.path("transferTransactionId").asLong();
        assertThat(get(CONVERSION + "/" + source + "/payments").path("items")).isEmpty();
        Map<String, Object> wrongFunding = request(reviewed);
        wrongFunding.put("fundedPrincipal", "790");
        json("POST", CONVERSION, wrongFunding, owner, 400);
        Map<String, Object> duplicate = request(reviewed);
        duplicate.put(
                "payments",
                List.of(
                        data(
                                "transactionId",
                                debit,
                                "sourceRevision",
                                reviewed.path("sourceRevision").asText(),
                                "component",
                                "PRINCIPAL")));
        json("POST", CONVERSION, duplicate, owner, 400);
        json("POST", CONVERSION, request(reviewed), register(), 404);
        jdbc.update("UPDATE transactions SET is_deleted = true WHERE id = ?", debit);
        assertThat(get(CONVERSION + "/candidates")).isEmpty();
        json("POST", CONVERSION, request(reviewed), owner, 400);
        assertThat(get("/liabilities")).isEmpty();
    }

    private void assertPaidHistory(String path, JsonNode first) throws Exception {
        JsonNode breakdown = get(path + "/breakdown");
        money(breakdown, "principalPaid", "800");
        money(breakdown, "interestPaid", "35.29");
        money(breakdown, "totalPaid", "835.29");
        assertThat(breakdown.path("linkedTransactionCount").asInt()).isEqualTo(2);
        money(breakdown, "linkedTransactionsTotalAmount", "835.29");
        JsonNode linked = get(path + "/transactions");
        assertThat(linked).hasSize(4);
        assertThat(linked.get(0).path("movementType").asText()).isEqualTo("INTEREST");
        assertThat(linked.get(1).path("movementType").asText()).isEqualTo("REPAYMENT");
        assertThat(linked.get(2).path("id")).isEqualTo(first.path("id"));
        assertThat(linked.get(2).path("liabilityId").asLong()).isPositive();
        money(linked.get(2), "principalAmount", "399.55");
        assertThat(linked.get(2).path("splits")).isEqualTo(first.path("splits"));
        assertThat(linked.get(3).path("movementType").asText()).isEqualTo("DISBURSEMENT");
        assertThat(get(path + "/amortization")).isEmpty();
        JsonNode paid = get(path + "/amortization/history");
        assertThat(paid).hasSize(3);
        assertThat(paid.get(0).path("transactionId")).isEqualTo(first.path("id"));
        money(paid.get(0), "paymentAmount", "425.89");
        money(paid.get(0), "principalPortion", "399.55");
        money(paid.get(0), "interestPortion", "26.34");
        money(paid.get(0), "remainingBalance", "400.45");
        money(paid.get(1), "paymentAmount", "409.40");
        money(paid.get(1), "remainingBalance", "10");
        money(paid.get(2), "paymentAmount", "0");
        money(paid.get(2), "principalPortion", "10");
        money(paid.get(2), "interestPortion", "-10");
        money(paid.get(2), "remainingBalance", "0");
    }

    private long imported(String type) throws Exception {
        long id =
                json(
                                "POST",
                                "/accounts",
                                data(
                                        "name",
                                        "Legacy " + type,
                                        "type",
                                        type,
                                        "currency",
                                        "EUR",
                                        "initialBalance",
                                        0,
                                        "openingDate",
                                        START),
                                owner,
                                201)
                        .path("id")
                        .asLong();
        jdbc.update("UPDATE accounts SET import_source = 'SKROOGE_JSON' WHERE id = ?", id);
        return id;
    }

    private JsonNode settle() throws Exception {
        transfer(source, bank, 800, START);
        JsonNode first = repayment("425.89", "26.34", "399.55", START.plusDays(20));
        repayment("409.40", "18.95", "390.45", START.plusDays(50));
        Map<String, Object> adjustment = movement(source, 10, START.plusDays(60));
        adjustment.putAll(data("type", "INCOME", "categoryId", interest));
        json("POST", "/transactions", adjustment, owner, 201);
        close(source);
        return first;
    }

    private void transfer(long from, long to, int amount, LocalDate day) throws Exception {
        json(
                "POST",
                "/transactions/transfer",
                data(
                        "type",
                        "TRANSFER",
                        "accountId",
                        from,
                        "toAccountId",
                        to,
                        "amount",
                        amount,
                        "currency",
                        "EUR",
                        "date",
                        day),
                owner,
                201);
    }

    private void close(long id) throws Exception {
        json("POST", "/accounts/" + id + "/close", null, owner, 204);
    }

    private JsonNode repayment(String gross, String charge, String principal, LocalDate day)
            throws Exception {
        return json(
                "POST",
                "/transactions",
                data(
                        "accountId",
                        source,
                        "currency",
                        "EUR",
                        "type",
                        "INCOME",
                        "date",
                        day,
                        "description",
                        "Instalment",
                        "amount",
                        principal,
                        "splits",
                        List.of(
                                data(
                                        "amount",
                                        charge,
                                        "direction",
                                        "EXPENSE",
                                        "categoryId",
                                        interest),
                                data("amount", gross, "direction", "INCOME", "toAccountId", bank))),
                owner,
                201);
    }

    private JsonNode get(String path) throws Exception {
        return json("GET", path, null, owner, 200);
    }

    private JsonNode candidate() throws Exception {
        JsonNode list = get(CONVERSION + "/candidates");
        assertThat(list).hasSize(1);
        assertThat(list.get(0).path("accountId").asLong()).isEqualTo(source);
        return list.get(0);
    }

    private Map<String, Object> request(JsonNode candidate) {
        return data(
                "operationId",
                UUID.randomUUID(),
                "accountId",
                source,
                "sourceRevision",
                candidate.path("sourceRevision").asText(),
                "fundedPrincipal",
                "800",
                "liability",
                data(
                        "name",
                        "Paid loan",
                        "type",
                        "AUTO_LOAN",
                        "currency",
                        "EUR",
                        "principal",
                        "800",
                        "currentBalance",
                        "0",
                        "startDate",
                        START,
                        "endDate",
                        START.plusDays(60)));
    }
}
