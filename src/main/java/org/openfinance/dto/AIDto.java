package org.openfinance.dto;

import com.fasterxml.jackson.annotation.JsonIgnore;
import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Data;
import lombok.NoArgsConstructor;

/**
 * DTO for AI chat requests and responses.
 *
 * @since Sprint 11 - AI Assistant Integration
 */
public class AIDto {
    /** Exact account valuation used for a verified reply, retained with the saved message. */
    public record Valuation(
            String amount, String currency, String baseAmount, String baseCurrency) {}

    /** User-facing work performed during one answer. Tool results stay in the ledger. */
    @JsonInclude(JsonInclude.Include.NON_NULL)
    public record Activity(
            String kind,
            String tool,
            String status,
            String subject,
            String start,
            String end,
            String summary) {
        public static Activity phase(String kind) {
            return new Activity(kind, null, null, null, null, null, null);
        }
    }

    /** Editable terms awaiting an explicit decision on the latest conversation turn. */
    public record SearchReview(UUID id, String query, boolean fullContext) {}

    /** Server-side checkpoint held in the saved message while awaiting a decision. */
    public record CompletedSearch(String proposal, String query, String evidence, String status) {}

    @JsonIgnoreProperties("answered")
    public record SearchContext(
            String proposal,
            List<CompletedSearch> completed,
            int scopeStart,
            boolean reviewFollowUps,
            boolean skipped) {}

    /** Only the comparison and its one-use decision ID are sent to the chat client. */
    public record EditReview(UUID id, TransactionEdit.Preview transaction) {}

    public enum EditScope {
        @JsonProperty("once")
        ONCE,
        @JsonProperty("session")
        SESSION,
        @JsonProperty("skip")
        SKIP
    }

    public record EditDecision(@NotNull UUID id, @NotNull EditScope scope) {}

    /**
     * Saved with the current question only. The client cannot supply tool arguments on approval.
     */
    public record EditContext(
            JsonNode arguments,
            EditScope permission,
            List<TransactionEdit> submitted,
            Set<Long> seenTransactions) {}

    public enum SearchScope {
        @JsonProperty("once")
        ONCE,
        @JsonProperty("session")
        SESSION
    }

    /** A null query skips further research. Older clients approved the whole answer. */
    public record SearchDecision(
            @NotNull UUID id, @Size(max = 2000) String query, SearchScope scope) {}

    /** Request DTO for sending a message to the AI assistant. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    @JsonIgnoreProperties("preset")
    public static class ChatRequest {

        /** User's question or message to the AI. */
        @NotBlank(message = "{ai.question.blank}")
        @Size(max = 2000, message = "{ai.question.size}")
        private String question;

        /**
         * Optional conversation ID to continue an existing conversation. If null, a new
         * conversation will be created.
         */
        @JsonProperty("conversation_id")
        private Long conversationId;

        /**
         * Whether to include full context (accounts, transactions, etc). If false, only minimal
         * context (net worth, account summary) is included.
         */
        @Builder.Default
        @JsonProperty("include_full_context")
        private Boolean includeFullContext = true;

        @Valid
        @JsonProperty("search_decision")
        private SearchDecision searchDecision;

        @Valid
        @JsonProperty("edit_decision")
        private EditDecision editDecision;

        @JsonIgnore private boolean reviewWebSearches;
        @JsonIgnore private List<Activity> priorActivity;
        @JsonIgnore private SearchContext searchContext;
        @JsonIgnore private EditReview pendingEdit;
        @JsonIgnore private EditContext editContext;
    }

    /** Response DTO containing AI assistant's reply. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ChatResponse {

        /** AI's response text. */
        private String response;

        @JsonInclude(JsonInclude.Include.NON_EMPTY)
        private List<Valuation> valuations;

        @JsonInclude(JsonInclude.Include.NON_EMPTY)
        private List<Activity> activity;

        @JsonProperty("search_review")
        @JsonInclude(JsonInclude.Include.NON_NULL)
        private SearchReview searchReview;

        @JsonProperty("edit_review")
        @JsonInclude(JsonInclude.Include.NON_NULL)
        private EditReview editReview;

        /** Conversation ID for this exchange. */
        @JsonProperty("conversation_id")
        private Long conversationId;

        /** Timestamp when response was generated. */
        private LocalDateTime timestamp;

        /** Token count (approximate) for context and response. */
        @JsonProperty("token_count")
        private Integer tokenCount;
    }

    /** DTO representing a single conversation summary. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ConversationSummary {

        /** Conversation ID. */
        private Long id;

        /** Conversation title (first question or auto-generated). */
        private String title;

        /** Number of messages in conversation. */
        @JsonProperty("message_count")
        private Integer messageCount;

        /** When conversation was created. */
        @JsonProperty("created_at")
        private LocalDateTime createdAt;

        /** When conversation was last updated. */
        @JsonProperty("updated_at")
        private LocalDateTime updatedAt;
    }

    /** DTO representing a full conversation with messages. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class ConversationDetail {

        /** Conversation ID. */
        private Long id;

        /** Conversation title. */
        private String title;

        /** List of messages in chronological order. */
        private List<Message> messages;

        /** When conversation was created. */
        @JsonProperty("created_at")
        private LocalDateTime createdAt;

        /** When conversation was last updated. */
        @JsonProperty("updated_at")
        private LocalDateTime updatedAt;
    }

    /** DTO representing a single message in a conversation. */
    @Data
    @Builder
    @NoArgsConstructor
    @AllArgsConstructor
    public static class Message {
        public static Message reply(String content) {
            return Message.builder().content(content).build();
        }

        /** Message role: "user" or "assistant". */
        private String role;

        /** Message content/text. */
        private String content;

        @JsonInclude(JsonInclude.Include.NON_EMPTY)
        private List<Valuation> valuations;

        @JsonInclude(JsonInclude.Include.NON_EMPTY)
        private List<Activity> activity;

        @JsonProperty("search_review")
        @JsonInclude(JsonInclude.Include.NON_NULL)
        private SearchReview searchReview;

        @JsonProperty("edit_review")
        @JsonInclude(JsonInclude.Include.NON_NULL)
        private EditReview editReview;

        @JsonInclude(JsonInclude.Include.NON_NULL)
        private EditContext editContext;

        @JsonInclude(JsonInclude.Include.NON_NULL)
        private SearchContext searchContext;

        /** When message was sent/received. */
        private LocalDateTime timestamp;
    }
}
