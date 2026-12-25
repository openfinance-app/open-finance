package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.LocalDate;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

@DisplayName("Reviewing missing assignments on existing transactions")
@TestPropertySource(properties = "application.ai.categorization.enabled=false")
class TransactionReviewIntegrationTest extends AuditApiTestSupport {
    private static final String CATEGORIES = "/transactions/review/uncategorized";
    private static final String PAYEES = "/transactions/review/missing-payee";

    @Test
    void previewsRulesWithoutPostingAndConfirmsOnlyTheReviewedValues() throws Exception {
        long cash = account(owner);
        JsonNode original = purchase(cash, "Metro terminal", null, null);
        rule(
                "Metro",
                List.of(
                        data("actionType", "SET_CATEGORY", "actionValue", "Travel:Metro"),
                        data("actionType", "SET_PAYEE", "actionValue", "Transit authority"),
                        data("actionType", "SET_AMOUNT", "actionValue", "999")));
        JsonNode before = history();
        JsonNode row = preview(CATEGORIES).path("content").get(0);
        assertThat(row.path("category").asText()).isEqualTo("Travel:Metro");
        assertThat(row.path("payee").asText()).isEqualTo("Transit authority");
        assertThat(row.path("validationErrors").toString()).contains("RULE_MATCH:");
        assertThat(row.path("transaction").path("id")).isEqualTo(original.path("id"));
        assertThat(history()).isEqualTo(before);
        assertThat(json("GET", "/categories", null, owner, 200)).isEmpty();
        assertThat(preview(PAYEES).path("totalElements").asLong()).isOne();

        Map<String, Object> choice = identity(row);
        choice.put("category", data("path", "Travel:Rail"));
        choice.put("payee", "Rail company");
        confirm(CATEGORIES, List.of(choice), 204);

        JsonNode saved = read(original);
        assertThat(saved.path("categoryName").asText()).isEqualTo("Rail");
        assertThat(saved.path("payee").asText()).isEqualTo("Rail company");
        assertThat(saved.path("payeeId").asLong()).isPositive();
        assertThat(saved.path("description").asText()).isEqualTo("Metro terminal");
        money(saved, "amount", "10");
        money(json("GET", "/accounts/" + cash, null, owner, 200), "ownBalance", "990");
        assertThat(
                        json("GET", "/transactions/search", null, owner, 200)
                                .path("totalElements")
                                .asLong())
                .isOne();
        assertThat(preview(CATEGORIES).path("content")).isEmpty();
        assertThat(preview(PAYEES).path("content")).isEmpty();
        confirm(CATEGORIES, List.of(choice), 409);
        assertThat(history().size()).isEqualTo(before.size() + 1);
        undoLastReview();
        assertThat(preview(CATEGORIES).path("totalElements").asLong()).isOne();
        assertThat(preview(PAYEES).path("totalElements").asLong()).isOne();
    }

    @Test
    void historyCanFillAPayeeOnACategorizedRowAndPreservesTheExistingCategoryAndBankStatus()
            throws Exception {
        long cash = account(owner);
        long meals = category("Meals");
        long business = category("Business");
        purchase(cash, "Orchard Street Bakery", "Bakery", meals);
        JsonNode original = purchase(cash, "Orchard Street Bakery", null, business);
        jdbc.update(
                "UPDATE transactions SET bank_review_pending = true WHERE id = ?",
                original.path("id").asLong());
        JsonNode row = preview(PAYEES).path("content").get(0);
        assertThat(row.path("payee").asText()).isEqualTo("Bakery");
        assertThat(row.path("categoryId").asLong()).isZero();
        assertThat(row.path("validationErrors").toString()).contains("AUTO-MATCH:");
        Map<String, Object> choice = identity(row);
        choice.put("payee", "Bakery");
        confirm(PAYEES, List.of(choice), 204);
        assertThat(read(original).path("categoryId").asLong()).isEqualTo(business);
        assertThat(read(original).path("bankReviewPending").asBoolean()).isTrue();
        assertThat(preview(PAYEES).path("content")).isEmpty();
        JsonNode next = purchase(cash, "Orchard Street Bakery", "Bakery", null);
        JsonNode suggestion = preview(CATEGORIES).path("content").get(0);
        assertThat(suggestion.path("transaction").path("id")).isEqualTo(next.path("id"));
        assertThat(suggestion.path("categoryId").asLong()).isEqualTo(business);
        assertThat(suggestion.path("payee").asText(null)).isNull();
    }

    @Test
    void appliesAPayeeDefaultToOlderBookingsAndTreatsBlankPayeesAsMissing() throws Exception {
        long cash = account(owner);
        JsonNode blank = purchase(cash, "Day ticket", "   ", null);
        purchase(cash, "Annual pass", "City rail", category("Old tickets"));
        JsonNode original = purchase(cash, "Annual pass", "City rail", null);
        long travel = category("Travel");
        long payee = original.path("payeeId").asLong();
        json(
                "PUT",
                "/payees/" + payee,
                data("name", "City rail", "categoryId", travel),
                owner,
                200);
        JsonNode entry = preview(CATEGORIES).path("content").get(0);
        assertThat(entry.path("transaction").path("id")).isEqualTo(original.path("id"));
        assertThat(entry.path("categoryId").asLong()).isEqualTo(travel);
        assertThat(read(original).path("categoryId").asLong()).isZero();
        JsonNode missing = preview(PAYEES).path("content");
        assertThat(missing).hasSize(1);
        assertThat(missing.get(0).path("transaction").path("id")).isEqualTo(blank.path("id"));
    }

    @Test
    void rejectsStaleDuplicateWrongScopeAndForeignRowsWithoutPartialWrites() throws Exception {
        long cash = account(owner);
        JsonNode first = purchase(cash, "A", "A", null);
        JsonNode second = purchase(cash, "B", "B", null);
        JsonNode page = preview(CATEGORIES);
        Map<String, Object> newer = identity(page.path("content").get(0));
        Map<String, Object> older = identity(page.path("content").get(1));
        assertThat(newer.get("id")).isEqualTo(second.path("id").asLong());
        newer.put("category", data("path", "Not created"));
        older.put("category", data("path", "Not created"));
        confirm(CATEGORIES, List.of(newer, newer), 409);
        confirm(PAYEES, List.of(newer), 409);
        Auth other = register();
        json("POST", CATEGORIES + "/confirm", data("rows", List.of(older)), other, 409);
        assertThat(json("POST", CATEGORIES + "/preview", null, other, 200).path("content"))
                .isEmpty();
        older.put("accountId", cash + 10);
        confirm(CATEGORIES, List.of(newer, older), 409);
        older.put("accountId", cash);
        older.put("updatedAt", "2000-01-01T00:00:00Z");
        confirm(CATEGORIES, List.of(newer, older), 409);
        confirm(CATEGORIES, List.of(identity(page.path("content").get(1))), 400);
        newer.put("category", data("path", "Rail::Metro"));
        confirm(CATEGORIES, List.of(newer), 400);
        newer.put("category", data("path", "A".repeat(101)));
        confirm(CATEGORIES, List.of(newer), 400);
        newer.put("category", data("id", 1, "path", "Unexpected"));
        confirm(CATEGORIES, List.of(newer), 400);
        newer.put("category", data());
        confirm(CATEGORIES, List.of(newer), 400);
        assertThat(read(first).path("categoryId").asLong()).isZero();
        assertThat(read(second).path("categoryId").asLong()).isZero();
        assertThat(json("GET", "/categories", null, owner, 200)).isEmpty();
    }

    @Test
    void rollsBackAnInvalidBatchAndUndoesAConfirmedBatchTogether() throws Exception {
        long cash = account(owner);
        JsonNode first = purchase(cash, "Day ticket", null, null);
        JsonNode second = purchase(cash, "Return ticket", null, null);
        JsonNode page = preview(CATEGORIES);
        Map<String, Object> newer = identity(page.path("content").get(0));
        Map<String, Object> older = identity(page.path("content").get(1));
        newer.put("category", data("path", "Travel:Rail"));
        newer.put("payee", "Rail company");
        long foreign =
                json("POST", "/categories", data("name", "Private"), register(), 201)
                        .path("id")
                        .asLong();
        older.put("category", data("id", foreign));
        JsonNode before = history();

        confirm(CATEGORIES, List.of(newer, older), 404);
        assertThat(read(second).path("payee").asText(null)).isNull();
        assertThat(read(second).path("categoryId").asLong()).isZero();
        assertThat(json("GET", "/categories", null, owner, 200)).isEmpty();
        assertThat(history()).isEqualTo(before);

        older.put("category", data("path", "Travel:Rail"));
        older.put("payee", "Rail company");
        confirm(CATEGORIES, List.of(newer, older), 204);
        JsonNode firstSaved = read(first);
        JsonNode secondSaved = read(second);
        assertThat(firstSaved.path("categoryId").asLong()).isPositive();
        assertThat(firstSaved.path("categoryId")).isEqualTo(secondSaved.path("categoryId"));
        assertThat(firstSaved.path("payeeId")).isEqualTo(secondSaved.path("payeeId"));
        assertThat(history().size()).isEqualTo(before.size() + 1);
        undoLastReview();
        assertThat(preview(CATEGORIES).path("totalElements").asLong()).isEqualTo(2);
        assertThat(preview(PAYEES).path("totalElements").asLong()).isEqualTo(2);
        assertThat(json("GET", "/categories", null, owner, 200)).isEmpty();
    }

    @Test
    void limitsThePageAndRejectsAnInvalidReasonOrConfirmation() throws Exception {
        long cash = account(owner);
        JsonNode first = purchase(cash, "Day ticket", null, null);
        purchase(cash, "Return ticket", null, null);
        JsonNode page = json("POST", PAYEES + "/preview?page=1&size=1", null, owner, 200);
        assertThat(page.path("totalElements").asLong()).isEqualTo(2);
        assertThat(page.path("content")).hasSize(1);
        assertThat(page.path("content").get(0).path("transaction").path("id"))
                .isEqualTo(first.path("id"));
        json("POST", PAYEES + "/preview?size=101", null, owner, 400);
        json("POST", PAYEES + "/preview?page=-1", null, owner, 400);
        json("POST", "/transactions/review/other/preview", null, owner, 400);
        confirm(PAYEES, List.of(), 400);
        Map<String, Object> choice = identity(page.path("content").get(0));
        choice.put("payee", "   ");
        confirm(PAYEES, List.of(choice), 400);
        choice.put("payee", "a".repeat(101));
        confirm(PAYEES, List.of(choice), 400);
        choice.put("payee", "Rail company");
        confirm(PAYEES, List.of(choice), 204);
        assertThat(preview(PAYEES).path("totalElements").asLong()).isOne();
        assertThat(preview(CATEGORIES).path("totalElements").asLong()).isEqualTo(2);
    }

    @Test
    void onlyMissingAllocationsNeedCategoriesAndTransferLegsAreExcluded() throws Exception {
        long cash = account(owner);
        long food = category("Meals");
        long gift = category("Gifts");
        Map<String, Object> split = movement(cash, 10, LocalDate.now());
        split.put("splits", List.of(data("amount", 4, "categoryId", food), data("amount", 6)));
        JsonNode payment = json("POST", "/transactions", split, owner, 201);
        Map<String, Object> transfer = movement(cash, 20, LocalDate.now());
        transfer.put("type", "TRANSFER");
        transfer.put("toAccountId", account(owner));
        json("POST", "/transactions/transfer", transfer, owner, 201);
        JsonNode page = preview(CATEGORIES);
        assertThat(page.path("totalElements").asInt()).isOne();
        JsonNode entry = page.path("content").get(0);
        JsonNode lines = entry.path("transaction").path("splits");
        Map<String, Object> choice = identity(entry);
        choice.put(
                "splits",
                List.of(data("id", lines.get(0).path("id"), "category", data("id", gift))));
        confirm(CATEGORIES, List.of(choice), 409);
        choice.put(
                "splits",
                List.of(data("id", lines.get(1).path("id"), "category", data("id", gift))));
        confirm(CATEGORIES, List.of(choice), 204);
        assertThat(preview(CATEGORIES).path("content")).isEmpty();
        JsonNode updated = read(payment).path("splits");
        assertThat(updated.get(0)).isEqualTo(lines.get(0));
        assertThat(updated.get(1).path("id")).isEqualTo(lines.get(1).path("id"));
        assertThat(updated.get(1).path("categoryId").asLong()).isEqualTo(gift);
        money(updated.get(1), "amount", "6");
        undoLastReview();
        assertThat(read(payment).path("splits")).isEqualTo(lines);
        assertThat(preview(CATEGORIES).path("totalElements").asLong()).isOne();
    }

    @Test
    void skippingImportRulesNeverRemovesAnExistingTransaction() throws Exception {
        JsonNode original = purchase(account(owner), "Test fee", null, null);
        rule(
                "Test fee",
                List.of(
                        data("actionType", "SET_PAYEE", "actionValue", "Ignore"),
                        data("actionType", "SKIP_TRANSACTION")));
        JsonNode entry = preview(PAYEES).path("content").get(0);
        assertThat(entry.path("validationErrors").toString()).contains("RULE_SKIP:");
        assertThat(entry.path("payee").asText(null)).isNull();
        assertThat(read(original).path("description").asText()).isEqualTo("Test fee");
    }

    private void rule(String text, List<Map<String, Object>> actions) throws Exception {
        json(
                "POST",
                "/transaction-rules",
                data(
                        "name",
                        "Test rule",
                        "priority",
                        0,
                        "isEnabled",
                        true,
                        "conditionMatch",
                        "AND",
                        "conditions",
                        List.of(
                                data(
                                        "field",
                                        "DESCRIPTION",
                                        "operator",
                                        "CONTAINS",
                                        "value",
                                        text)),
                        "actions",
                        actions),
                owner,
                201);
    }

    private long category(String name) throws Exception {
        return json("POST", "/categories", data("name", name), owner, 201).path("id").asLong();
    }

    private JsonNode purchase(long account, String description, String payee, Long categoryId)
            throws Exception {
        Map<String, Object> request = movement(account, 10, LocalDate.now());
        request.put("description", description);
        request.put("payee", payee);
        request.put("categoryId", categoryId);
        return json("POST", "/transactions", request, owner, 201);
    }

    private JsonNode read(JsonNode original) throws Exception {
        return json("GET", "/transactions/" + original.path("id").asLong(), null, owner, 200);
    }

    private JsonNode history() throws Exception {
        return json("GET", "/history?entityType=TRANSACTION", null, owner, 200).path("content");
    }

    private void undoLastReview() throws Exception {
        json(
                "POST",
                "/history/" + history().get(0).path("id").asLong() + "/undo",
                null,
                owner,
                200);
    }

    private JsonNode preview(String scope) throws Exception {
        return json("POST", scope + "/preview", null, owner, 200);
    }

    private Map<String, Object> identity(JsonNode entry) {
        JsonNode row = entry.path("transaction");
        return data(
                "id",
                row.path("id").asLong(),
                "accountId",
                row.path("accountId").asLong(),
                "updatedAt",
                row.path("updatedAt").asText());
    }

    private void confirm(String scope, List<Map<String, Object>> rows, int status)
            throws Exception {
        json("POST", scope + "/confirm", data("rows", rows), owner, status);
    }
}
