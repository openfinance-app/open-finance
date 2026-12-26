package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assumptions.assumeFalse;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.multipart;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.image.BufferedImage;
import java.io.ByteArrayOutputStream;
import java.math.BigDecimal;
import java.time.DateTimeException;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.stream.LongStream;
import javax.imageio.ImageIO;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.dto.TransactionEdit;
import org.openfinance.exception.TransactionEditException;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionKeyCache;
import org.openfinance.service.ai.EditTransactionTool;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.mock.web.MockMultipartFile;

@DisplayName("Assistant transaction suggestions and document lookups")
class AssistantTransactionIntegrationTest extends AuditApiTestSupport {
    private static final String QUEUE = "/transactions/ai-edits";
    @Autowired private TransactionEditService editService;
    @Autowired private EncryptionKeyCache keys;

    @Test
    void proposalLeavesTheLedgerAndHistoryAloneUntilAnUndoableApproval() throws Exception {
        long cash = account(owner);
        long tx = purchase(cash);
        long category =
                json("POST", "/categories", data("name", "Travel"), owner, 201).path("id").asLong();
        jdbc.update("UPDATE transactions SET bank_review_pending = true WHERE id = ?", tx);
        JsonNode before = read(tx);
        JsonNode history = actions();
        String yesterday = LocalDate.now().minusDays(1).toString();
        Map<String, Object> proposal = airportShuttle(tx, yesterday);
        TransactionEdit saved = propose(owner, proposal);
        long id = saved.id();
        assertThat(id).isPositive();
        assertThat(propose(owner, proposal)).isEqualTo(saved);
        assertEncryptedSuggestion(id);
        assertThat(read(tx))
                .isEqualTo(
                        ((com.fasterxml.jackson.databind.node.ObjectNode) before)
                                .put("aiReviewPending", true));
        assertMcpShowsPostedValuesOnly(tx);
        assertThat(actions()).isEqualTo(history);
        balance(cash, "990");
        assertThat(flagged()).isEqualTo(1);
        json("POST", QUEUE + "/" + id + "/approve", null, owner, 204);
        assertThat(pending()).isEmpty();
        assertThat(flagged()).isZero();
        JsonNode updated = read(tx);
        assertThat(updated.path("aiReviewPending").asBoolean()).isFalse();
        assertThat(updated.path("date").asText()).isEqualTo(yesterday);
        assertThat(updated.path("description").asText()).isEqualTo("Airport shuttle");
        assertThat(updated.path("categoryId").asLong()).isEqualTo(category);
        assertThat(updated.path("payee").asText()).isEqualTo("Terminal Taxi");
        assertThat(updated.path("notes").asText()).isEqualTo("Gate 42");
        assertThat(updated.path("bankReviewPending").asBoolean()).isTrue();
        money(updated, "amount", "27.45");
        balance(cash, "972.55");
        assertThat(actions()).hasSize(history.size() + 1);
        json(
                "POST",
                "/history/" + actions().get(0).path("id").asLong() + "/undo",
                null,
                owner,
                200);
        balance(cash, "990");
    }

    private Map<String, Object> airportShuttle(long tx, String yesterday) {
        return data(
                "transactionId",
                tx,
                "amount",
                "27.45",
                "date",
                yesterday,
                "description",
                "Airport shuttle",
                "payee",
                "Terminal Taxi",
                "notes",
                "Gate 42",
                "tags",
                "work,travel",
                "category",
                "Travel",
                "isReconciled",
                true,
                "paymentMethod",
                "CASH");
    }

    private void assertEncryptedSuggestion(long id) throws Exception {
        assertThat(pending()).hasSize(1);
        assertThat(pending().at("/0/changes").findValuesAsText("after"))
                .contains("Travel", "Gate 42", "27.45");
        assertThat(
                        jdbc.queryForObject(
                                "SELECT changes FROM pending_transaction_edits WHERE id = ?",
                                String.class,
                                id))
                .doesNotContain("Gate 42", "Terminal Taxi", "Airport shuttle", "27.45");
    }

    private void assertMcpShowsPostedValuesOnly(long tx) throws Exception {
        JsonNode rows =
                json(
                                "POST",
                                "/mcp",
                                data(
                                        "jsonrpc",
                                        "2.0",
                                        "id",
                                        1,
                                        "method",
                                        "tools/call",
                                        "params",
                                        data(
                                                "name",
                                                "transactions",
                                                "arguments",
                                                data("recordId", tx))),
                                owner,
                                200)
                        .at("/result/structuredContent/entries");
        assertThat(rows).hasSize(1);
        assertThat(rows.at("/0/aiReviewPending").isMissingNode()).isTrue();
        assertThat(rows.at("/0/id").asLong()).isEqualTo(tx);
        assertThat(rows.toString()).doesNotContain("Gate 42", "27.45");
    }

    @Test
    void approvingSelectedSuggestionsAppliesOneUndoableChangeAndKeepsOtherFlags() throws Exception {
        long cash = account(owner);
        long first = purchase(cash);
        long untouched = purchase(cash);
        long last = purchase(cash);
        jdbc.update("UPDATE transactions SET bank_review_pending = true WHERE id = ?", first);
        long a = propose(owner, data("transactionId", first, "amount", "42.45")).id();
        long b = suggest(untouched, "Later");
        long c = suggest(last, "Station receipt");
        JsonNode history = actions();
        balance(cash, "970");

        json("POST", QUEUE + "/approve", data("ids", List.of(c, a)), owner, 204);

        money(read(first), "amount", "42.45");
        assertThat(read(first).path("bankReviewPending").asBoolean()).isTrue();
        assertThat(read(last).path("notes").asText()).isEqualTo("Station receipt");
        assertThat(read(untouched).hasNonNull("notes")).isFalse();
        assertThat(pending()).hasSize(1);
        assertThat(pending().at("/0/id").asLong()).isEqualTo(b);
        assertThat(flagged()).isEqualTo(1);
        balance(cash, "937.55");
        assertThat(actions()).hasSize(history.size() + 1);
        json(
                "POST",
                "/history/" + actions().get(0).path("id").asLong() + "/undo",
                null,
                owner,
                200);
        balance(cash, "970");
        money(read(first), "amount", "10");
        assertThat(read(last).hasNonNull("notes")).isFalse();
    }

    @Test
    void aStaleEditRollsBackTheWholeApprovalButCanBeDiscardedWithOtherSuggestions()
            throws Exception {
        long cash = account(owner);
        long first = purchase(cash);
        long second = purchase(cash);
        long third = purchase(cash);
        long a = propose(owner, data("transactionId", first, "amount", "30")).id();
        long b = suggest(second, "Stale");
        long c = suggest(third, "Keep pending");
        json("PATCH", "/transactions/" + second + "/metadata", data("notes", "Manual"), owner, 200);
        JsonNode history = actions();
        JsonNode before = pending();
        Map<String, Object> selection = data("ids", List.of(a, b));

        json("POST", QUEUE + "/approve", selection, owner, 409);

        assertThat(pending()).isEqualTo(before);
        assertThat(actions()).isEqualTo(history);
        money(read(first), "amount", "10");
        balance(cash, "970");
        json("POST", QUEUE + "/discard", selection, owner, 204);
        assertThat(read(second).path("notes").asText()).isEqualTo("Manual");
        assertThat(pending()).hasSize(1);
        assertThat(pending().at("/0/id").asLong()).isEqualTo(c);
        assertThat(flagged()).isEqualTo(1);
        assertThat(actions()).isEqualTo(history);
        balance(cash, "970");
    }

    @Test
    void bulkDecisionsRequireDistinctOwnedSuggestionIdsAndNeverApplyReplacements()
            throws Exception {
        long cash = account(owner);
        long first = purchase(cash);
        long second = purchase(cash);
        long a = suggest(first, "Keep");
        long b = suggest(second, "Old");
        json("DELETE", QUEUE + "/" + b, null, owner, 204);
        suggest(second, "Replacement");
        Auth other = register();
        JsonNode before = pending();
        JsonNode history = actions();
        for (String action : List.of("/approve", "/discard")) {
            String url = QUEUE + action;
            json("POST", url, data("ids", List.of()), owner, 400);
            json("POST", url, data("ids", List.of(a, -1L)), owner, 400);
            json("POST", url, data("ids", List.of(a, a)), owner, 400);
            json(
                    "POST",
                    url,
                    data("ids", LongStream.rangeClosed(1, 101).boxed().toList()),
                    owner,
                    400);
            json("POST", url, data("ids", List.of(a)), other, 404);
            json("POST", url, data("ids", List.of(a, b)), owner, 404);
            assertThat(pending()).isEqualTo(before);
            assertThat(actions()).isEqualTo(history);
            assertThat(read(first).hasNonNull("notes")).isFalse();
            balance(cash, "980");
        }
    }

    @Test
    void discardAndStaleDecisionsCannotOverwriteTheLedgerOrAReplacement() throws Exception {
        long cash = account(owner);
        long tx = purchase(cash);
        JsonNode original = read(tx);
        long first = suggest(tx, "first");
        reject(owner, data("transactionId", tx, "notes", "replacement"));
        json("DELETE", QUEUE + "/" + first, null, owner, 204);
        assertThat(read(tx)).isEqualTo(original);
        long next = suggest(tx, "second");
        assertThat(next).isNotEqualTo(first);
        json("POST", QUEUE + "/" + first + "/approve", null, owner, 404);
        Map<String, Object> manual = movement(cash, 14, LocalDate.now());
        manual.put("notes", "manual");
        json("PUT", "/transactions/" + tx, manual, owner, 200);
        assertThat(pending().at("/0/stale").asBoolean()).isTrue();
        json("POST", QUEUE + "/" + next + "/approve", null, owner, 409);
        assertThat(read(tx).path("notes").asText()).isEqualTo("manual");
        json("DELETE", QUEUE + "/" + next, null, owner, 204);
        assertThat(pending()).isEmpty();
        balance(cash, "986");
    }

    @Test
    void categoryRenameAndDeletionInvalidatePendingEditsEvenIfThePostingIsUnchanged()
            throws Exception {
        long tx = purchase(account(owner));
        long category =
                json("POST", "/categories", data("name", "Fares"), owner, 201).path("id").asLong();
        long first = propose(owner, data("transactionId", tx, "categoryId", category)).id();
        json("PUT", "/categories/" + category, data("name", "Equipment"), owner, 200);
        assertThat(pending().at("/0/stale").asBoolean()).isTrue();
        json("POST", QUEUE + "/" + first + "/approve", null, owner, 409);
        json("DELETE", QUEUE + "/" + first, null, owner, 204);
        long second = propose(owner, data("transactionId", tx, "categoryId", category)).id();
        json("DELETE", "/categories/" + category, null, owner, 204);
        assertThat(pending().at("/0/stale").asBoolean()).isTrue();
        json("POST", QUEUE + "/" + second + "/approve", null, owner, 409);
        json("DELETE", QUEUE + "/" + second, null, owner, 204);
        assertThat(read(tx).hasNonNull("categoryId")).isFalse();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void clearsTextAndPaymentMethodWithoutReplacingUnspecifiedFields(boolean alsoChangeAmount)
            throws Exception {
        long cash = account(owner);
        Map<String, Object> initial = movement(cash, 10, LocalDate.now());
        initial.putAll(
                data(
                        "description",
                        "Retained",
                        "notes",
                        "Removed",
                        "paymentMethod",
                        "CASH",
                        "isReconciled",
                        true,
                        "payee",
                        "West Pier"));
        long tx = json("POST", "/transactions", initial, owner, 201).path("id").asLong();
        Map<String, Object> input =
                data("transactionId", tx, "paymentMethod", "", "notes", "", "isReconciled", false);
        if (alsoChangeAmount) input.put("amount", "14.32");
        TransactionEdit proposed = propose(owner, input);
        long edit = proposed.id();
        assertThat(proposed.changes())
                .extracting(TransactionEdit.Change::before)
                .contains("Removed", "CASH", "true");
        json("POST", QUEUE + "/" + edit + "/approve", null, owner, 204);
        JsonNode updated = read(tx);
        assertThat(updated.path("description").asText()).isEqualTo("Retained");
        assertThat(updated.path("payee").asText()).isEqualTo("West Pier");
        assertThat(updated.hasNonNull("notes")).isFalse();
        assertThat(updated.hasNonNull("paymentMethod")).isFalse();
        assertThat(updated.path("isReconciled").asBoolean(true)).isFalse();
        balance(cash, alsoChangeAmount ? "985.68" : "990");
    }

    @Test
    void aDeletedTransactionCanNeverBeEditedOrRecreatedByApproval() throws Exception {
        long cash = account(owner);
        long tx = purchase(cash);
        long proposal = suggest(tx, "Before deletion");
        json("DELETE", "/transactions/" + tx, null, owner, 204);
        assertThat(pending()).isEmpty();
        assertThat(flagged()).isZero();
        json("POST", QUEUE + "/" + proposal + "/approve", null, owner, 404);
        reject(owner, data("transactionId", tx, "notes", "After deletion"));
        balance(cash, "1000");
    }

    @Test
    void reviewIsOwnerOnlyAndTheModelCannotSelfApproveOrSupplyExtraFields() throws Exception {
        long tx = purchase(account(owner));
        Auth other = register();
        long foreign =
                json("POST", "/categories", data("name", "Foreign"), other, 201)
                        .path("id")
                        .asLong();
        for (Map<String, Object> invalid :
                List.of(
                        data("transactionId", tx),
                        data("transactionId", tx, "amount", "-15"),
                        data("transactionId", tx, "amount", "Infinity"),
                        data("transactionId", tx, "date", "2026-02-31"),
                        data("transactionId", tx, "date", "+10000-12-31"),
                        data("transactionId", tx, "date", "0000-01-01"),
                        data("transactionId", tx, "categoryId", foreign),
                        data("transactionId", tx, "notes", "a".repeat(1001)),
                        data("transactionId", tx, "userId", other.id(), "notes", "no"),
                        data("transactionId", tx, "notes", "no", "approve", true),
                        data("transactionId", tx, "bankReviewPending", false),
                        data("transactionId", tx, "notes", false),
                        data("transactionId", tx, "isDeleted", true))) {
            reject(owner, invalid);
        }
        reject(other, data("transactionId", tx, "notes", "no"));
        assertThat(pending()).isEmpty();
        long id = suggest(tx, "Only me");
        assertThat(json("GET", QUEUE, null, other, 200)).isEmpty();
        json("POST", QUEUE + "/" + id + "/approve", null, other, 404);
        json("DELETE", QUEUE + "/" + id, null, other, 404);
        assertThat(pending()).hasSize(1);
        json("POST", QUEUE + "/" + id + "/approve", null, owner, 204);
        assertThat(read(tx).path("notes").asText()).isEqualTo("Only me");
        json("POST", QUEUE + "/" + id + "/approve", null, owner, 404);
        assertThat(pending()).isEmpty();
    }

    @Test
    void portableBackupRestoresSuggestionsOnTheCorrectRemappedTransactions() throws Exception {
        assumeFalse(
                System.getenv()
                        .getOrDefault("SPRING_DATASOURCE_URL", "")
                        .startsWith("jdbc:postgresql:"));
        long tx = purchase(account(owner));
        long category =
                json("POST", "/categories", data("name", "Ferries"), owner, 201)
                        .path("id")
                        .asLong();
        long original =
                propose(
                                owner,
                                data(
                                        "transactionId",
                                        tx,
                                        "categoryId",
                                        category,
                                        "notes",
                                        "Pier seven"))
                        .id();
        long backup =
                json("POST", "/backup/create", data("description", "Pending edits"), owner, 201)
                        .path("id")
                        .asLong();
        json("POST", "/backup/restore/" + backup, data("masterPassword", MASTER), owner, 200);
        JsonNode restored = pending().path(0);
        assertThat(restored.path("id").asLong()).isGreaterThan(original);
        assertThat(restored.path("stale").asBoolean(true)).isFalse();
        long replacement = restored.path("transactionId").asLong();
        assertThat(replacement).isNotEqualTo(tx);
        assertThat(read(replacement).path("notes").asText("")).isEmpty();
        json("POST", QUEUE + "/" + restored.path("id").asLong() + "/approve", null, owner, 204);
        assertThat(read(replacement).path("notes").asText()).isEqualTo("Pier seven");
        assertThat(read(replacement).path("categoryName").asText()).isEqualTo("Ferries");
    }

    @Test
    void rotatingTheMasterPasswordKeepsTheSuggestionEncryptedAndReviewable() throws Exception {
        long tx = purchase(account(owner));
        long edit = suggest(tx, "Airport receipt");
        String query = "SELECT changes FROM pending_transaction_edits WHERE id = ?";
        String ciphertext = jdbc.queryForObject(query, String.class, edit);
        JsonNode rotation =
                json(
                        "PUT",
                        "/users/me/master-password",
                        data(
                                "currentMasterPassword",
                                MASTER,
                                "newMasterPassword",
                                "ReviewChange123!"),
                        owner,
                        200);
        owner = new Auth(owner.id(), owner.token(), rotation.path("encryptionKey").asText());
        assertThat(jdbc.queryForObject(query, String.class, edit))
                .isNotEqualTo(ciphertext)
                .doesNotContain("Airport receipt");
        assertThat(pending().at("/0/changes/0/after").asText()).isEqualTo("Airport receipt");
        json("POST", QUEUE + "/" + edit + "/approve", null, owner, 204);
        assertThat(read(tx).path("notes").asText()).isEqualTo("Airport receipt");
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void aNoteCanChangeWithoutReplacingSplitsOrCurrencyConversions(boolean split) throws Exception {
        long cash = account(owner);
        Map<String, Object> input = movement(cash, 90, LocalDate.now());
        if (split) input.put("splits", List.of(data("amount", 60), data("amount", 30)));
        else
            input.putAll(
                    data(
                            "originalAmount",
                            100,
                            "originalCurrency",
                            "USD",
                            "conversionRate",
                            new BigDecimal("0.9")));
        long tx = json("POST", "/transactions", input, owner, 201).path("id").asLong();
        JsonNode before = read(tx);
        for (Map<String, Object> change :
                List.of(
                        data("transactionId", tx, "amount", "11", "notes", "not saved"),
                        data(
                                "transactionId",
                                tx,
                                "date",
                                LocalDate.now().minusDays(1).toString()))) {
            reject(owner, change);
        }
        assertThat(pending()).isEmpty();
        long note = suggest(tx, "Already paid");
        json("POST", QUEUE + "/" + note + "/approve", null, owner, 204);
        JsonNode edited = read(tx);
        assertThat(edited.path("notes").asText()).isEqualTo("Already paid");
        for (String field :
                List.of(
                        "amount",
                        "date",
                        "splits",
                        "originalCurrency",
                        "originalAmount",
                        "conversionRate"))
            assertThat(edited.path(field)).as(field).isEqualTo(before.path(field));
        if (split) assertThat(edited.path("splits")).hasSize(2);
        else assertThat(edited.path("originalCurrency").asText()).isEqualTo("USD");
        balance(cash, "910");
    }

    @Test
    void rejectsStructuralChangesToTransfersButAllowsMetadataWithoutBreakingThePair()
            throws Exception {
        long a = account(owner);
        long b =
                json(
                                "POST",
                                "/accounts",
                                data(
                                        "name",
                                        "Reserve",
                                        "type",
                                        "SAVINGS",
                                        "initialBalance",
                                        0,
                                        "currency",
                                        "EUR"),
                                owner,
                                201)
                        .path("id")
                        .asLong();
        Map<String, Object> transfer = movement(a, 10, LocalDate.now());
        transfer.put("type", "TRANSFER");
        transfer.put("toAccountId", b);
        long tx = json("POST", "/transactions/transfer", transfer, owner, 201).path("id").asLong();
        reject(owner, data("transactionId", tx, "amount", "20"));
        long id = suggest(tx, "Transfer note");
        json("POST", QUEUE + "/" + id + "/approve", null, owner, 204);
        assertThat(read(tx).path("notes").asText()).isEqualTo("Transfer note");
        balance(a, "990");
        balance(b, "10");
    }

    /** Explicitly opt in. Only the test user's generated image and synthetic data can be sent. */
    @Test
    @EnabledIfEnvironmentVariable(named = "OPEN_FINANCE_LIVE_AI", matches = "true")
    void liveOpenAIReadsReceiptAndProposesAnEdit() throws Exception {
        long cash = account(owner);
        long tx = purchase(cash);
        mvc.perform(
                        multipart("/api/v1/attachments")
                                .file(
                                        new MockMultipartFile(
                                                "file", "receipt.png", "image/png", receipt()))
                                .param("entityType", "TRANSACTION")
                                .param("entityId", String.valueOf(tx))
                                .header("Authorization", "Bearer " + owner.token())
                                .header("X-Encryption-Session", owner.session()))
                .andExpect(status().isCreated());
        String question =
                "Read the attached receipt image for my North Pier purchase. Propose editing that transaction's notes to exactly the receipt reference code printed on it, with no other text. Tell me the code and what is pending.";
        JsonNode answer = json("POST", "/ai/chat", data("question", question), owner, 200);
        assertThat(answer.path("activity").findValuesAsText("tool"))
                .contains("transactions", "read_attachments", "edit_transaction");
        assertThat(answer.at("/edit_review/transaction/changes/0/after").asText())
                .isEqualTo("QUARTZ-7426");
        assertThat(pending()).isEmpty();
        assertThat(flagged()).isZero();
        balance(cash, "990");
        JsonNode approved =
                json(
                        "POST",
                        "/ai/chat",
                        data(
                                "question",
                                question,
                                "conversation_id",
                                answer.path("conversation_id").asLong(),
                                "edit_decision",
                                data("id", answer.at("/edit_review/id").asText(), "scope", "once")),
                        owner,
                        200);
        assertThat(approved.path("response").asText()).contains("QUARTZ-7426");
        assertThat(pending()).hasSize(1);
        assertThat(pending().at("/0/changes/0/after").asText()).isEqualTo("QUARTZ-7426");
        assertThat(read(tx).path("notes").asText("")).isEmpty();
        balance(cash, "990");
        json("POST", QUEUE + "/" + pending().at("/0/id").asLong() + "/approve", null, owner, 204);
        assertThat(read(tx).path("notes").asText()).isEqualTo("QUARTZ-7426");
    }

    private byte[] receipt() throws Exception {
        BufferedImage image = new BufferedImage(800, 360, BufferedImage.TYPE_INT_RGB);
        Graphics2D graphics = image.createGraphics();
        try {
            graphics.setColor(Color.WHITE);
            graphics.fillRect(0, 0, 800, 360);
            graphics.setColor(Color.BLACK);
            graphics.setFont(new Font(Font.MONOSPACED, Font.BOLD, 32));
            graphics.drawString("NORTH PIER  /  SAMPLE RECEIPT", 25, 70);
            graphics.drawString("Total: EUR 10.00", 25, 150);
            graphics.drawString("Reference code: QUARTZ-7426", 25, 235);
        } finally {
            graphics.dispose();
        }
        ByteArrayOutputStream bytes = new ByteArrayOutputStream();
        ImageIO.write(image, "png", bytes);
        return bytes.toByteArray();
    }

    private long purchase(long account) throws Exception {
        Map<String, Object> request = movement(account, 10, LocalDate.now());
        request.put("description", "North Pier purchase");
        return json("POST", "/transactions", request, owner, 201).path("id").asLong();
    }

    private long suggest(long tx, String notes) {
        return propose(owner, data("transactionId", tx, "notes", notes)).id();
    }

    private TransactionEdit propose(Auth user, Map<String, Object> args) {
        EncryptionContext.setKey(keys.getKeyBySessionToken(user.session()).orElseThrow());
        try {
            EditTransactionTool request = EditTransactionTool.parse(mapper.valueToTree(args));
            TransactionEdit.Preview preview =
                    editService.preview(user.id(), request, Locale.ENGLISH);
            return editService.propose(user.id(), request, Locale.ENGLISH, preview);
        } finally {
            EncryptionContext.clear();
        }
    }

    private void reject(Auth user, Map<String, Object> args) {
        assertThatThrownBy(() -> propose(user, args))
                .as(args.toString())
                .isInstanceOfAny(
                        TransactionEditException.class,
                        IllegalArgumentException.class,
                        DateTimeException.class);
    }

    private JsonNode read(long tx) throws Exception {
        return json("GET", "/transactions/" + tx, null, owner, 200);
    }

    private JsonNode actions() throws Exception {
        return json("GET", "/history?entityType=TRANSACTION", null, owner, 200).path("content");
    }

    private JsonNode pending() throws Exception {
        return json("GET", QUEUE, null, owner, 200);
    }

    private int flagged() throws Exception {
        return json("GET", "/transactions/search?aiReviewPending=true", null, owner, 200)
                .path("totalElements")
                .asInt();
    }

    private void balance(long cash, String expected) throws Exception {
        money(json("GET", "/accounts/" + cash, null, owner, 200), "ownBalance", expected);
    }
}
