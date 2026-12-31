package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assumptions.assumeTrue;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Value;

/** Tests use two real encrypted ledgers and the same endpoints used by the editor. */
class MixedPaymentIntegrationTest extends AuditApiTestSupport {
    @Value("${spring.datasource.url}")
    private String databaseUrl;

    private JsonNode get(String path) throws Exception {
        return json("GET", path, null, owner, 200);
    }

    private JsonNode summary(String query) throws Exception {
        return get("/transactions/summary?" + query);
    }

    private void balance(long id, String expected) throws Exception {
        money(get("/accounts/" + id), "ownBalance", expected);
    }

    private Map<String, Object> payment(long account, String type, String amount, Object... parts) {
        return data(
                "accountId",
                account,
                "currency",
                "EUR",
                "date",
                START.plusDays(2).toString(),
                "type",
                type,
                "amount",
                amount,
                "description",
                "Agency",
                "splits",
                List.of(parts));
    }

    private Map<String, Object> transfer(long account, String amount, String direction) {
        return data(
                "toAccountId",
                account,
                "amount",
                amount,
                "direction",
                direction,
                "description",
                "Deposit");
    }

    private long category() throws Exception {
        return json(
                        "POST",
                        "/categories",
                        data("name", "Agency fee", "type", "EXPENSE"),
                        owner,
                        201)
                .path("id")
                .asLong();
    }

    @Test
    void canAnnotateAConvertedLoanStatementButCannotRewriteItsAllocations() throws Exception {
        long bank = account(owner), debt = account(owner);
        Map<String, Object> line = transfer(bank, "210", "INCOME");
        Map<String, Object> interest =
                data("amount", "10", "categoryId", category(), "direction", "EXPENSE");
        Map<String, Object> request = payment(debt, "INCOME", "200", line, interest);
        JsonNode created = json("POST", "/transactions", request, owner, 201);
        long mirror = created.path("splits").get(0).path("transferTransactionId").asLong();
        String path = "/transactions/" + created.path("id").asLong();
        line.put("transferTransactionId", mirror);
        jdbc.update(
                "UPDATE accounts SET liability_converted_at=? WHERE id=?", START.plusDays(3), debt);

        request.put("notes", "Checked statement");
        JsonNode saved = json("PUT", path, request, owner, 200);
        assertThat(saved.path("notes").asText()).isEqualTo("Checked statement");
        assertThat(saved.path("splits").get(0).path("transferTransactionId").asLong())
                .isEqualTo(mirror);
        request.put("date", START.plusDays(1).toString());
        json("PUT", path, request, owner, 400);
        request.put("date", START.plusDays(2).toString());
        line.put("amount", "211");
        interest.put("amount", "11");
        json("PUT", path, request, owner, 400);
        money(get("/transactions/" + mirror), "amount", "210");
        balance(debt, "1200");
        balance(bank, "790");
    }

    @Test
    void canAnnotateAPaymentToAConvertedAccountWithoutReposting() throws Exception {
        long bank = account(owner), debt = account(owner);
        Map<String, Object> line = transfer(debt, "200", "EXPENSE");
        Map<String, Object> request =
                payment(
                        bank,
                        "EXPENSE",
                        "210",
                        line,
                        data("amount", "10", "categoryId", category()));
        JsonNode created = json("POST", "/transactions", request, owner, 201);
        long mirror = created.path("splits").get(0).path("transferTransactionId").asLong();
        String path = "/transactions/" + created.path("id").asLong();
        line.put("transferTransactionId", mirror);
        jdbc.update(
                "UPDATE accounts SET liability_converted_at=? WHERE id=?", START.plusDays(3), debt);
        request.put("notes", "Checked statement");
        JsonNode saved = json("PUT", path, request, owner, 200);
        assertThat(saved.path("notes").asText()).isEqualTo("Checked statement");
        assertThat(saved.path("splits").get(0).path("transferTransactionId").asLong())
                .isEqualTo(mirror);
        request.put("amount", "211");
        line.put("amount", "201");
        json("PUT", path, request, owner, 400);
        money(get("/transactions/" + mirror), "amount", "200");
        balance(debt, "1200");
        balance(bank, "790");
    }

    @Test
    void independentSplitStatementDateSurvivesEditsAndInvalidatesEarlierBalances()
            throws Exception {
        long bank = account(owner), deposit = account(owner);
        Map<String, Object> line = transfer(deposit, "200", "EXPENSE");
        Map<String, Object> request =
                payment(
                        bank,
                        "EXPENSE",
                        "210",
                        line,
                        data("amount", "10", "categoryId", category()));
        JsonNode created = json("POST", "/transactions", request, owner, 201);
        long mirror = created.path("splits").get(0).path("transferTransactionId").asLong();
        String path = "/transactions/" + created.path("id").asLong();
        line.put("transferTransactionId", mirror);
        jdbc.update(
                "UPDATE transactions SET transaction_date=? WHERE id=?", START.toString(), mirror);
        jdbc.update("UPDATE users SET base_currency='EUR' WHERE id=?", owner.id());
        money(history(START, START).get(0), "netWorth", "2200");
        line.put("amount", "201");
        request.put("amount", "211");
        json("PUT", path, request, owner, 200);
        assertThat(get("/transactions/" + mirror).path("date").asText())
                .isEqualTo(START.toString());
        money(history(START, START).get(0), "netWorth", "2201");
        json("DELETE", path, null, owner, 204);
        money(history(START, START).get(0), "netWorth", "2000");
    }

    @Test
    void oneStatementTwoAccountsAndOnlyTheFeeIsSpending() throws Exception {
        long bank = account(owner), deposit = account(owner), category = category();
        var request =
                payment(
                        bank,
                        "EXPENSE",
                        "382.65",
                        transfer(deposit, "200", "EXPENSE"),
                        data(
                                "amount",
                                "182.65",
                                "categoryId",
                                category,
                                "tags",
                                List.of("office")));
        JsonNode created = json("POST", "/transactions", request, owner, 201);
        long id = created.path("id").asLong();
        JsonNode leg = created.path("splits").get(0);
        long mirror = leg.path("transferTransactionId").asLong();
        assertThat(mirror).isPositive();
        assertThat(leg.path("toAccountId").asLong()).isEqualTo(deposit);
        assertThat(leg.path("toAccountName").asText()).isEqualTo("Private cash");
        money(leg, "transferAmount", "200");
        money(get("/transactions/" + id), "amount", "382.65");
        JsonNode other = get("/transactions/" + mirror);
        assertThat(other.path("splitParentId").asLong()).isEqualTo(id);
        assertThat(
                        get("/transactions/transfers/" + other.path("transferId").asText())
                                .path("id")
                                .asLong())
                .isEqualTo(id);
        assertThat(get("/transactions")).hasSize(2);
        balance(bank, "617.35");
        balance(deposit, "1200");
        money(summary(""), "expenseAmount", "182.65");
        money(summary(""), "transferNetAmount", "0");
        money(summary("accountId=" + bank), "transferNetAmount", "-200");
        money(summary("categoryId=" + category), "netAmount", "-182.65");
        money(summary("tag=office"), "netAmount", "-182.65");
        money(summary("accountId=" + bank + "&type=TRANSFER"), "netAmount", "-200");
        JsonNode splitTransfers = summary("hasSplits=true&type=TRANSFER");
        assertThat(splitTransfers.path("transactionCount").asInt()).isOne();
        money(splitTransfers, "netAmount", "-200");
        money(summary("excludeTransfers=true"), "netAmount", "-182.65");
        JsonNode daily =
                get(
                        "/dashboard/cashflow-history?granularity=DAY&year="
                                + START.getYear()
                                + "&month="
                                + START.getMonthValue());
        money(daily.get(2), "expense", "182.65");
        money(daily.get(2), "income", "0");
        json("DELETE", "/transactions/" + mirror, null, owner, 400);
        balance(deposit, "1200");
    }

    @Test
    void editRemoveDeleteAndUndoKeepBothAccountsTogether() throws Exception {
        long bank = account(owner), deposit = account(owner);
        var line = transfer(deposit, "200", "EXPENSE");
        var request = payment(bank, "EXPENSE", "220", line, data("amount", 20));
        JsonNode created = json("POST", "/transactions", request, owner, 201);
        String url = "/transactions/" + created.path("id").asLong();
        long mirror = created.path("splits").get(0).path("transferTransactionId").asLong();
        line.put("transferTransactionId", mirror);
        line.put("amount", 250);
        request.put("amount", 270);
        JsonNode changed = json("PUT", url, request, owner, 200);
        assertThat(changed.path("splits").get(0).path("transferTransactionId").asLong())
                .isEqualTo(mirror);
        balance(bank, "730");
        balance(deposit, "1250");
        json("DELETE", url, null, owner, 204);
        balance(bank, "1000");
        balance(deposit, "1000");
        long action =
                get("/history?entityType=TRANSACTION&size=10")
                        .path("content")
                        .get(0)
                        .path("id")
                        .asLong();
        json("POST", "/history/" + action + "/undo", Map.of(), owner, 200);
        balance(bank, "730");
        balance(deposit, "1250");
        money(get(url).path("splits").get(0), "transferAmount", "250");
        json("POST", "/history/" + action + "/redo", Map.of(), owner, 200);
        assertThat(get("/transactions")).isEmpty();
        json("POST", "/history/" + action + "/undo", Map.of(), owner, 200);
        json("PUT", url, movement(bank, 40, START), owner, 200);
        balance(bank, "960");
        balance(deposit, "1000");
        assertThat(get("/transactions")).hasSize(1);
    }

    @Test
    void netCreditWithInterestAndNetDebitWithRefundUseEachLineDirection() throws Exception {
        long bank = account(owner), loan = account(owner), fee = category();
        json(
                "POST",
                "/transactions",
                payment(
                        loan,
                        "INCOME",
                        "399.55",
                        transfer(bank, "425.89", "INCOME"),
                        data("categoryId", fee, "amount", "26.34", "direction", "EXPENSE")),
                owner,
                201);
        balance(bank, "574.11");
        balance(loan, "1399.55");
        money(summary(""), "incomeAmount", "0");
        money(summary(""), "expenseAmount", "26.34");
        money(summary("type=EXPENSE&excludeTransfers=true"), "expenseAmount", "26.34");
        assertThat(summary("type=INCOME&excludeTransfers=true").path("transactionCount").asInt())
                .isZero();
        money(summary("categoryId=" + fee), "netAmount", "-26.34");
        json(
                "POST",
                "/transactions",
                payment(
                        bank,
                        "EXPENSE",
                        "652.73",
                        data("amount", "623.44"),
                        data("amount", 48),
                        data("amount", "18.71", "direction", "INCOME")),
                owner,
                201);
        money(summary(""), "incomeAmount", "18.71");
        money(summary(""), "expenseAmount", "697.78");
        money(summary(""), "netAmount", "-679.07");
        balance(bank, "-78.62");
    }

    @Test
    void crossCurrencyLinesRequireAndKeepTheOtherStatementAmount() throws Exception {
        long bank = account(owner);
        long wallet =
                json(
                                "POST",
                                "/accounts",
                                data(
                                        "name",
                                        "Wallet",
                                        "type",
                                        "CHECKING",
                                        "currency",
                                        "USD",
                                        "initialBalance",
                                        0,
                                        "openingDate",
                                        START.toString()),
                                owner,
                                201)
                        .path("id")
                        .asLong();
        var line = transfer(wallet, "50", "EXPENSE");
        var request = payment(bank, "EXPENSE", "53", line, data("amount", 3));
        json("POST", "/transactions", request, owner, 400);
        line.put("transferAmount", "56.78");
        JsonNode created = json("POST", "/transactions", request, owner, 201);
        JsonNode split = get("/transactions/" + created.path("id").asLong()).path("splits").get(0);
        money(split, "transferAmount", "56.78");
        assertThat(split.path("transferCurrency").asText()).isEqualTo("USD");
        balance(bank, "947");
        balance(wallet, "56.78");
        money(summary(""), "transferNetAmount", "0");
        money(summary(""), "expenseAmount", "3");
    }

    @Test
    void multipleLinksCanBeReorderedAndDetachedWithoutLosingOrDuplicatingTheOtherPostings()
            throws Exception {
        long bank = account(owner), deposit = account(owner), wallet = account(owner);
        var outgoing = transfer(deposit, "70", "EXPENSE");
        var incoming = transfer(wallet, "20", "INCOME");
        var fee = data("amount", "5", "direction", "EXPENSE");
        var request = payment(bank, "EXPENSE", "55", outgoing, incoming, fee);
        JsonNode created = json("POST", "/transactions", request, owner, 201);
        String url = "/transactions/" + created.path("id").asLong();
        long first = created.path("splits").get(0).path("transferTransactionId").asLong();
        long second = created.path("splits").get(1).path("transferTransactionId").asLong();
        assertThat(first).isNotEqualTo(second);
        balance(bank, "945");
        balance(deposit, "1070");
        balance(wallet, "980");
        money(summary(""), "expenseAmount", "5");
        money(summary(""), "transferNetAmount", "0");
        money(summary("accountId=" + bank), "transferNetAmount", "-50");
        incoming.put("transferTransactionId", first);
        outgoing.put("transferTransactionId", first);
        json("PUT", url, request, owner, 400);
        balance(wallet, "980");
        balance(deposit, "1070");
        incoming.put("transferTransactionId", second);
        var reordered = payment(bank, "EXPENSE", "55", incoming, fee, outgoing);
        JsonNode edited = json("PUT", url, reordered, owner, 200);
        assertThat(edited.path("splits").get(0).path("transferTransactionId").asLong())
                .isEqualTo(second);
        assertThat(edited.path("splits").get(2).path("transferTransactionId").asLong())
                .isEqualTo(first);
        json("PUT", url, payment(bank, "INCOME", "15", fee, incoming), owner, 200);
        balance(wallet, "980");
        balance(deposit, "1000");
        balance(bank, "1015");
        assertThat(get("/transactions")).hasSize(2);
        money(summary(""), "netAmount", "-5");
    }

    @Test
    void rejectsWrongSignsForeignAccountsAndUnrelatedPostingIdsAtomically() throws Exception {
        long bank = account(owner), deposit = account(owner);
        var line = transfer(deposit, "20", "INCOME");
        var request = payment(bank, "EXPENSE", "30", line, data("amount", 10));
        json("POST", "/transactions", request, owner, 400);
        line.put("direction", "EXPENSE");
        line.put("toAccountId", bank);
        json("POST", "/transactions", request, owner, 400);
        line.put("toAccountId", account(register()));
        json("POST", "/transactions", request, owner, 404);
        line.put("toAccountId", deposit);
        line.put("transferTransactionId", 1);
        json("POST", "/transactions", request, owner, 400);
        line.remove("transferTransactionId");
        line.put("transferAmount", 21);
        json("POST", "/transactions", request, owner, 400);
        line.remove("transferAmount");
        line.put("categoryId", category());
        json("POST", "/transactions", request, owner, 400);
        assertThat(get("/transactions")).isEmpty();
        balance(bank, "1000");
        balance(deposit, "1000");
    }

    @Test
    void deletingTheOtherAccountCannotEraseTheFeeAndDeletingTheStatementReversesOnlyOnce()
            throws Exception {
        long bank = account(owner), deposit = account(owner);
        var request =
                payment(
                        bank,
                        "EXPENSE",
                        "215",
                        transfer(deposit, "200", "EXPENSE"),
                        data("amount", "15"));
        JsonNode statement = json("POST", "/transactions", request, owner, 201);
        long other = statement.path("splits").get(0).path("transferTransactionId").asLong();
        json("PUT", "/transactions/" + other, request, owner, 400);
        json("DELETE", "/accounts/" + deposit + "/permanent", null, owner, 400);
        balance(bank, "785");
        balance(deposit, "1200");
        json("DELETE", "/accounts/" + bank + "/permanent", null, owner, 204);
        balance(deposit, "1000");
        assertThat(get("/transactions")).isEmpty();
    }

    @Test
    void backupRemapsTheLinkAndLeavesAPaymentEditable() throws Exception {
        assumeTrue(databaseUrl.startsWith("jdbc:sqlite:"));
        long bank = account(owner), deposit = account(owner);
        json(
                "POST",
                "/transactions",
                payment(
                        bank,
                        "EXPENSE",
                        "120",
                        transfer(deposit, "100", "EXPENSE"),
                        data("amount", 20)),
                owner,
                201);
        JsonNode backup = json("POST", "/backup/create", data("description", "Mixed"), owner, 201);
        json(
                "POST",
                "/backup/restore/" + backup.path("id").asLong(),
                data("masterPassword", MASTER),
                owner,
                200);
        JsonNode restored = get("/transactions");
        assertThat(restored).hasSize(2);
        JsonNode parent =
                restored.get(0).path("hasSplits").asBoolean() ? restored.get(0) : restored.get(1);
        long mirror = parent.path("splits").get(0).path("transferTransactionId").asLong();
        assertThat(get("/transactions/" + mirror).path("splitParentId"))
                .isEqualTo(parent.path("id"));
        json("DELETE", "/transactions/" + parent.path("id").asLong(), null, owner, 204);
        assertThat(get("/transactions")).isEmpty();
    }
}
