package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import lombok.Getter;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.AIDto;
import org.openfinance.dto.TransactionEdit;
import org.openfinance.entity.EntityType;
import org.openfinance.exception.TransactionEditException;
import org.openfinance.service.TransactionEditService;
import org.springframework.dao.OptimisticLockingFailureException;

/** Private tool state for one question, including any pauses for user decisions. */
@RequiredArgsConstructor
final class AssistantActions {
    private final TransactionEditService edits;
    private final AttachmentReader attachments;
    private final Map<Long, TransactionEdit> submitted = new LinkedHashMap<>();
    private final Set<Long> seen = new HashSet<>();
    @Getter private AIDto.EditReview pending;
    private JsonNode arguments;
    private AIDto.EditScope permission;

    record Result(String status, String output) {}

    void observe(ConversationLedger ledger) {
        for (JsonNode row : ledger.entries())
            if ("transaction".equals(row.path("record").asText()))
                seen.add(row.path("id").asLong());
    }

    AIDto.EditContext checkpoint() {
        // A web search may pause a question after the lookup but before the edit request.
        if (seen.isEmpty() && permission == null && submitted.isEmpty()) return null;
        return new AIDto.EditContext(
                arguments, permission, List.copyOf(submitted.values()), Set.copyOf(seen));
    }

    void restore(AIDto.EditContext saved) {
        if (saved == null) return;
        arguments = saved.arguments();
        permission = saved.permission();
        seen.addAll(saved.seenTransactions());
        saved.submitted().forEach(edit -> submitted.put(edit.transactionId(), edit));
    }

    void decide(Long owner, Locale locale, AIDto.EditReview review, AIDto.EditDecision decision) {
        permission = decision.scope();
        if (permission != AIDto.EditScope.SKIP) {
            try {
                EditTransactionTool input = EditTransactionTool.parse(arguments);
                if (!seen.contains(input.transactionId()) || !review.id().equals(decision.id()))
                    throw new IllegalArgumentException("Unrecognized transaction review");
                submit(owner, input, locale, review.transaction());
            } catch (TransactionEditException | IllegalArgumentException invalid) {
                throw new OptimisticLockingFailureException("This transaction preview has expired");
            }
        }
        arguments = null;
    }

    List<TransactionEdit> submitted() {
        return List.copyOf(submitted.values());
    }

    boolean skipped() {
        return permission == AIDto.EditScope.SKIP;
    }

    static boolean supports(String name) {
        return EditTransactionTool.NAME.equals(name) || AttachmentQuery.NAME.equals(name);
    }

    /** The structured planner sends exactly the same arguments as native calls, as pairs. */
    static ObjectNode arguments(JsonNode selected) {
        JsonNode filters = selected.path("filters");
        if (!filters.isArray()) throw new IllegalArgumentException("Expected filters");
        ObjectNode args = JsonNodeFactory.instance.objectNode();
        for (JsonNode pair : filters) {
            String key = pair.path("name").textValue();
            if (key == null || pair.size() != 2 || !pair.has("value") || args.has(key))
                throw new IllegalArgumentException("Invalid argument");
            args.set(key, pair.get("value"));
        }
        return args;
    }

    Result execute(
            String name,
            JsonNode args,
            Long owner,
            Locale locale,
            Map<LedgerQuery, ConversationLedger> reads,
            long deadline)
            throws IOException {
        if (EditTransactionTool.NAME.equals(name)) return edit(owner, locale, args);
        AttachmentQuery query = AttachmentQuery.parse(args);
        requireRecord(reads, query.entityType(), query.entityId());
        return new Result("done", attachments.read(owner, query, deadline));
    }

    private Result edit(Long owner, Locale locale, JsonNode args) {
        if (skipped())
            return new Result("skipped", "The user skipped further edits for this question.");
        EditTransactionTool input = EditTransactionTool.parse(args);
        if (!seen.contains(input.transactionId()))
            throw new IllegalArgumentException("Look up the target first");
        if (submitted.containsKey(input.transactionId()))
            return new Result(
                    "reused",
                    "A suggestion is already pending for this transaction. No additional changes were saved.");
        TransactionEdit.Preview preview = edits.preview(owner, input, locale);
        if (permission != AIDto.EditScope.SESSION) {
            pending = new AIDto.EditReview(UUID.randomUUID(), preview);
            arguments = args.deepCopy();
            return new Result("pending", "Awaiting permission to submit this suggestion.");
        }
        submit(owner, input, locale, preview);
        return new Result(
                "done", "Submitted for review in Transactions. Nothing has been applied.");
    }

    private void submit(
            Long owner, EditTransactionTool input, Locale locale, TransactionEdit.Preview preview) {
        TransactionEdit saved = edits.propose(owner, input, locale, preview);
        submitted.put(saved.transactionId(), saved);
    }

    private void requireRecord(
            Map<LedgerQuery, ConversationLedger> reads, EntityType type, long id) {
        for (Map.Entry<LedgerQuery, ConversationLedger> read : reads.entrySet()) {
            for (JsonNode row : read.getValue().entries()) {
                boolean match =
                        switch (type) {
                            case TRANSACTION -> "transaction".equals(row.path("record").asText());
                            case ACCOUNT -> "account".equals(row.path("record").asText());
                            case ASSET -> "holding".equals(row.path("record").asText());
                            case LIABILITY -> "loanTerms".equals(row.path("record").asText());
                            case REAL_ESTATE -> "property".equals(row.path("record").asText());
                            case RECURRING_TRANSACTION -> read.getKey().focus()
                                    == LedgerQuery.Section.RECURRING_BILLS;
                            default -> false;
                        };
                if (match && row.path("id").asLong() == id) return;
                if (type == EntityType.LIABILITY && row.path("liabilityId").asLong() == id) return;
            }
        }
        throw new IllegalArgumentException("Look up the target first");
    }
}
