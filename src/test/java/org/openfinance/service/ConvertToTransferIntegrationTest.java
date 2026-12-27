package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.openfinance.entity.Transaction;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionKeyCache;
import org.openfinance.util.BankReference;
import org.springframework.beans.factory.annotation.Autowired;

/** Conversion keeps the original statement row and posts just the missing side. */
class ConvertToTransferIntegrationTest extends AuditApiTestSupport {
    @Autowired private TransactionRepository transactions;
    @Autowired private EncryptionKeyCache keys;

    @Test
    void convertsCategorizedExpenseOnceAndRestoresItInOneUndo() throws Exception {
        long from = account(owner);
        long to = account(owner);
        long category = category();
        Map<String, Object> payment = movement(from, 100, START);
        payment.putAll(
                data(
                        "categoryId",
                        category,
                        "isReconciled",
                        true,
                        "notes",
                        "Monthly saving",
                        "tags",
                        List.of("reserve"),
                        "payee",
                        "My bank",
                        "paymentMethod",
                        "BANK_TRANSFER"));
        JsonNode original = create(payment);
        long id = original.path("id").asLong();
        Map<String, Object> request = conversion(original, to, "EUR");
        long before = historySize();
        JsonNode converted = json("POST", path(id), request, owner, 200);
        assertThat(converted.path("id").asLong()).isEqualTo(id);
        assertThat(converted.path("transferId").asText()).isNotBlank();
        assertThat(converted.path("isReconciled").asBoolean()).isTrue();
        assertThat(converted.path("categoryId").isNull()).isTrue();
        money(converted, "transferAmount", "100");
        assertPair(from, to, converted.path("transferId").asText());
        JsonNode credit = onlyEntry(to);
        assertThat(credit.path("isReconciled").asBoolean()).isFalse();
        for (String field :
                List.of("description", "notes", "payee", "tags", "paymentMethod", "date")) {
            assertThat(credit.path(field)).as(field).isEqualTo(original.path(field));
        }
        assertThat(historySize()).isEqualTo(before + 1);
        json("POST", path(id), request, owner, 400);
        balance(from, "900");
        balance(to, "1100");
        String history =
                "/history/"
                        + jdbc.queryForObject(
                                "SELECT MAX(id) FROM operation_history WHERE user_id = ?",
                                Long.class,
                                owner.id());
        json("POST", history + "/undo", null, owner, 200);
        assertThat(onlyEntry(from).path("categoryId").asLong()).isEqualTo(category);
        assertThat(onlyEntry(from).path("transferId").isNull()).isTrue();
        assertThat(entries(to)).isEmpty();
        balance(from, "900");
        balance(to, "1000");
        json("POST", history + "/redo", null, owner, 200);
        assertPair(from, to, converted.path("transferId").asText());
        balance(from, "900");
        balance(to, "1100");
    }

    @Test
    void incomingEntryStaysOnReceivingAccountAndPairRemainsEditableAndDeletable() throws Exception {
        long from = account(owner);
        long to = account(owner);
        Map<String, Object> income = movement(to, 100, START);
        income.put("type", "INCOME");
        income.put("isReconciled", true);
        JsonNode original = create(income);
        long id = original.path("id").asLong();
        JsonNode converted = json("POST", path(id), conversion(original, from, "EUR"), owner, 200);
        String transfer = converted.path("transferId").asText();
        assertPair(from, to, transfer);
        assertThat(onlyEntry(to).path("id").asLong()).isEqualTo(id);
        balance(from, "900");
        balance(to, "1100");
        String pairPath = "/transactions/transfers/" + transfer;
        assertThat(json("GET", pairPath, null, owner, 200).path("accountId").asLong())
                .isEqualTo(from);
        json(
                "PUT",
                pairPath,
                data(
                        "fromAccountId",
                        from,
                        "toAccountId",
                        to,
                        "amount",
                        "125",
                        "currency",
                        "EUR",
                        "date",
                        START.toString()),
                owner,
                200);
        balance(from, "875");
        balance(to, "1125");
        assertThat(onlyEntry(from).path("isReconciled").asBoolean()).isFalse();
        assertThat(onlyEntry(to).path("isReconciled").asBoolean()).isTrue();
        json("DELETE", "/transactions/" + id, null, owner, 204);
        assertThat(entries(from)).isEmpty();
        assertThat(entries(to)).isEmpty();
        balance(from, "1000");
        balance(to, "1000");
    }

    @Test
    void keepsBankIdentityReviewAndPrecisionOnTheOriginalOnly() throws Exception {
        long from = account(owner);
        long to = account(owner);
        Map<String, Object> payment = movement(from, 10, START);
        payment.put("amount", "10.000000000000000001");
        long id = create(payment).path("id").asLong();
        EncryptionContext.setKey(keys.getKeyBySessionToken(owner.session()).orElseThrow());
        try {
            Transaction row = transactions.findById(id).orElseThrow();
            row.setExternalReference(BankReference.of("a".repeat(64), "b".repeat(64)));
            transactions.saveAndFlush(row);
        } finally {
            EncryptionContext.clear();
        }
        jdbc.update("UPDATE transactions SET bank_review_pending = true WHERE id = ?", id);
        JsonNode original = onlyEntry(from);
        json("POST", path(id), conversion(original, to, "EUR"), owner, 200);
        assertThat(onlyEntry(from).path("bankSynced").asBoolean()).isTrue();
        assertThat(onlyEntry(from).path("bankReviewPending").asBoolean()).isTrue();
        assertThat(onlyEntry(to).path("bankSynced").asBoolean()).isFalse();
        assertThat(onlyEntry(to).path("bankReviewPending").asBoolean()).isFalse();
        assertThat(onlyEntry(to).path("exactValues").path("amount").asText())
                .isEqualTo("10.000000000000000001");
        JsonNode summary = json("GET", "/transactions/summary", null, owner, 200);
        money(summary, "incomeAmount", "0");
        money(summary, "expenseAmount", "0");
        money(summary, "transferNetAmount", "0");
        assertThat(
                        json("GET", "/transactions/search?excludeTransfers=true", null, owner, 200)
                                .path("content"))
                .isEmpty();
    }

    @Test
    void combinesAnAmountDateAndMetadataCorrectionWithConversionAtomically() throws Exception {
        long from = account(owner);
        long to = account(owner);
        JsonNode original = create(movement(from, 100, START));
        long id = original.path("id").asLong();
        Map<String, Object> request = conversion(original, to, "EUR");
        Map<String, Object> changes = movement(from, 45, START.minusDays(1));
        changes.put("description", "Corrected saving");
        request.put("changes", changes);
        long before = historySize();
        request.put("otherAmount", "44.99");
        json("POST", path(id), request, owner, 400);
        balance(from, "900");
        balance(to, "1000");
        assertThat(onlyEntry(from).path("description")).isEqualTo(original.path("description"));
        assertThat(entries(to)).isEmpty();
        assertThat(historySize()).isEqualTo(before);
        request.remove("otherAmount");
        json("POST", path(id), request, owner, 200);
        assertThat(historySize()).isEqualTo(before + 1);
        balance(from, "955");
        balance(to, "1045");
        for (long account : List.of(from, to)) {
            JsonNode row = onlyEntry(account);
            assertThat(row.path("description").asText()).isEqualTo("Corrected saving");
            assertThat(row.path("date").asText()).isEqualTo(START.minusDays(1).toString());
            assertThat(
                            json("GET", "/accounts/" + account, null, owner, 200)
                                    .path("openingDate")
                                    .asText())
                    .isEqualTo(START.minusDays(1).toString());
        }
    }

    @Test
    void rejectsForeignSameMissingAndStaleAccountsOrEntriesWithoutChangingEitherBalance()
            throws Exception {
        Auth anotherUser = register();
        long from = account(owner);
        long to = account(owner);
        long foreign = account(anotherUser);
        JsonNode original = create(movement(from, 100, START));
        long id = original.path("id").asLong();
        Map<String, Object> request = conversion(original, to, "EUR");
        json("POST", path(id), request, anotherUser, 404);
        json("POST", path(id), conversion(original, foreign, "EUR"), owner, 404);
        json("POST", path(id), conversion(original, from, "EUR"), owner, 400);
        json("POST", path(id), data(), owner, 400);
        json("POST", path(id), conversion(original, to, "USD"), owner, 409);
        json("PUT", "/transactions/" + id, movement(from, 75, START), owner, 200);
        json("POST", path(id), request, owner, 409);
        balance(from, "925");
        balance(to, "1000");
        assertThat(entries(to)).isEmpty();
        json("DELETE", "/transactions/" + id, null, owner, 204);
        json("POST", path(id), request, owner, 404);
        balance(from, "1000");
    }

    @Test
    void simultaneousEditsCannotMoveOrRelinkTheOriginalEntry() throws Exception {
        long from = account(owner);
        long to = account(owner);
        JsonNode original = create(movement(from, 100, START));
        long id = original.path("id").asLong();
        Map<String, Object> request = conversion(original, to, "EUR");
        long before = historySize();
        for (Map<String, Object> invalid :
                List.of(
                        data("accountId", to),
                        data("type", "INCOME"),
                        data("currency", "USD"),
                        data("categoryId", 1),
                        data("toAccountId", to),
                        data("assetId", 1),
                        data("liabilityId", 1),
                        data("splits", List.of(data("amount", 100, "categoryId", 1))))) {
            Map<String, Object> changes = movement(from, 100, START);
            changes.putAll(invalid);
            request.put("changes", changes);
            json("POST", path(id), request, owner, 400);
        }
        assertThat(historySize()).isEqualTo(before);
        assertThat(onlyEntry(from).path("transferId").isNull()).isTrue();
        assertThat(entries(to)).isEmpty();
        balance(from, "900");
        balance(to, "1000");
    }

    @Test
    void rejectsSplitsAndLoanPaymentsEvenIfTheSubmittedEditOmitsThoseLinks() throws Exception {
        long from = account(owner);
        long to = account(owner);
        long category = category();
        Map<String, Object> split = movement(from, 100, START);
        split.put(
                "splits",
                List.of(
                        data("categoryId", category, "amount", 60),
                        data("categoryId", category, "amount", 40)));
        Map<String, Object> linked = movement(from, 100, START);
        linked.put("liabilityId", loan(START));
        for (JsonNode original : List.of(create(split), create(linked))) {
            Map<String, Object> request = conversion(original, to, "EUR");
            request.put("changes", movement(from, 50, START));
            json("POST", path(original.path("id").asLong()), request, owner, 400);
        }
        assertThat(entries(to)).isEmpty();
        balance(from, "800");
        balance(to, "1000");
    }

    private long category() throws Exception {
        return json("POST", "/categories", data("name", "Food", "type", "EXPENSE"), owner, 201)
                .path("id")
                .asLong();
    }

    private JsonNode create(Map<String, Object> payload) throws Exception {
        long id = json("POST", "/transactions", payload, owner, 201).path("id").asLong();
        return json("GET", "/transactions/" + id, null, owner, 200);
    }

    private Map<String, Object> conversion(JsonNode original, long otherAccount, String currency) {
        return data(
                "otherAccountId",
                otherAccount,
                "otherCurrency",
                currency,
                "updatedAt",
                original.path("updatedAt").asText());
    }

    private String path(long id) {
        return "/transactions/" + id + "/convert-to-transfer";
    }

    private JsonNode entries(long account) throws Exception {
        return json("GET", "/transactions/search?accountId=" + account, null, owner, 200)
                .path("content");
    }

    private JsonNode onlyEntry(long account) throws Exception {
        JsonNode page = entries(account);
        assertThat(page).hasSize(1);
        return page.get(0);
    }

    private void balance(long account, String expected) throws Exception {
        money(json("GET", "/accounts/" + account, null, owner, 200), "ownBalance", expected);
    }

    private long historySize() {
        return jdbc.queryForObject(
                "SELECT COUNT(*) FROM operation_history WHERE user_id = ?", Long.class, owner.id());
    }

    private void assertPair(long from, long to, String transferId) throws Exception {
        JsonNode debit = onlyEntry(from);
        JsonNode credit = onlyEntry(to);
        assertThat(debit.path("type").asText()).isEqualTo("EXPENSE");
        assertThat(debit.path("toAccountId").asLong()).isEqualTo(to);
        assertThat(credit.path("type").asText()).isEqualTo("INCOME");
        assertThat(credit.path("toAccountId").asLong()).isEqualTo(from);
        for (JsonNode entry : List.of(debit, credit)) {
            assertThat(entry.path("transferId").asText()).isEqualTo(transferId);
            assertThat(entry.path("categoryId").isNull()).isTrue();
        }
    }
}
