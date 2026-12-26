package org.openfinance.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.function.Consumer;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.AIDto;
import org.openfinance.entity.AIConversation;
import org.openfinance.entity.User;
import org.openfinance.entity.UserSettings;
import org.openfinance.exception.ResourceNotFoundException;
import org.openfinance.repository.AIConversationRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.repository.UserSettingsRepository;
import org.openfinance.service.ai.AIProvider;
import org.openfinance.service.ai.AIRequestLimits;
import org.openfinance.service.ai.EditTransactionTool;
import org.openfinance.service.ai.LedgerChatAgent;
import org.openfinance.service.ai.WebSearchQuery;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.MessageSource;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;
import reactor.core.publisher.Flux;

/**
 * Service for managing AI assistant interactions and conversations.
 *
 * <p>Orchestrates the AI assistant workflow:
 *
 * <ol>
 *   <li>Load or create conversation
 *   <li>Provide the current question and conversation history to the configured model
 *   <li>Run the financial lookups the model requests to answer the question
 *   <li>Save conversation messages
 *   <li>Return formatted response
 * </ol>
 *
 * @since Sprint 11 - AI Assistant Integration
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class AIService {

    private static final TypeReference<List<AIDto.Message>> MESSAGES_TYPE =
            new TypeReference<>() {};

    private final AIProvider aiProvider;
    private final AIConversationWriter conversationWriter;
    private final AIRequestLimits requestLimits;
    private final LedgerChatAgent chatAgent;
    private final AIConversationRepository conversationRepository;
    private final UserRepository userRepository;
    private final UserSettingsRepository userSettingsRepository;
    private final ObjectMapper objectMapper;
    private final MessageSource messageSource;

    @Value("${application.ai.ollama.max-history-messages:10}")
    private int maxHistoryMessages;

    /**
     * Sends a question to the AI assistant and returns a response.
     *
     * <p><strong>Workflow:</strong>
     *
     * <ol>
     *   <li>Load conversation (or create new)
     *   <li>Load conversation history
     *   <li>Answer the request with the financial context it needs
     *   <li>Save user message and AI response
     *   <li>Return formatted response DTO
     * </ol>
     *
     * @param userId User ID making the request
     * @param request Chat request containing question and optional conversation ID
     * @return saved conversation ID and answer
     * @throws ResourceNotFoundException if conversation not found or not owned by user
     */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public AIDto.ChatResponse askQuestion(Long userId, AIDto.ChatRequest request) {
        return askQuestion(userId, request, steps -> {});
    }

    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public AIDto.ChatResponse askQuestion(
            Long userId, AIDto.ChatRequest request, Consumer<List<AIDto.Activity>> progress) {
        log.info(
                "Processing AI request for user {} (conversation: {}, question length: {})",
                userId,
                request.getConversationId(),
                request.getQuestion().length());

        long deadline = requestLimits.deadline();

        // 0. Resolve user locale
        Optional<UserSettings> settings = userSettingsRepository.findByUserId(userId);
        Locale locale =
                settings.map(UserSettings::getLanguage)
                        .map(Locale::forLanguageTag)
                        .orElse(Locale.ENGLISH);
        request.setReviewWebSearches(settings.map(UserSettings::isReviewWebSearches).orElse(false));

        // 1. Load or create conversation
        AIConversation conversation = loadOrCreateConversation(userId, request.getConversationId());

        List<AIDto.Message> history = parseMessages(conversation.getMessages());
        if (request.getSearchDecision() != null || request.getEditDecision() != null) {
            claimDecision(conversation, history, request, locale);
        } else if (!history.isEmpty() && isReview(history.getLast())) {
            closeReview(history.getLast(), locale);
        }
        String instructions = messageSource.getMessage("ai.chat.instructions", null, locale);
        AIDto.Message reply =
                chatAgent.answer(
                        userId,
                        request,
                        locale,
                        instructions,
                        history,
                        maxHistoryMessages,
                        deadline,
                        progress);

        // 4. Save conversation messages
        if (isReview(reply)) reply.setContent(reviewText(reply, locale));
        saveConversationMessages(conversation, history, request.getQuestion(), reply);

        // 5. Generate title if first message
        if (conversation.getTitle() == null) {
            conversation.setTitle(generateConversationTitle(request.getQuestion()));
        }
        conversation = conversationWriter.save(conversation);

        // 6. Return formatted response
        return buildChatResponse(conversation, reply);
    }

    /** Buffered compatibility API. Resolve and persist on the authenticated servlet thread. */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public Flux<String> streamQuestion(Long userId, AIDto.ChatRequest request) {
        return Flux.just(askQuestion(userId, request).getResponse());
    }

    /**
     * Retrieves all conversations for a user.
     *
     * @param userId User ID
     * @return List of conversation summaries
     */
    @Transactional(readOnly = true)
    public List<AIDto.ConversationSummary> listConversations(Long userId) {
        log.debug("Listing conversations for user {}", userId);

        List<AIConversation> conversations =
                conversationRepository.findByUser_IdOrderByCreatedAtDesc(userId);

        return conversations.stream().map(this::toConversationSummary).collect(Collectors.toList());
    }

    /**
     * Retrieves a specific conversation with full message history.
     *
     * @param userId User ID (for ownership verification)
     * @param conversationId Conversation ID
     * @return Conversation detail with messages
     * @throws ResourceNotFoundException if conversation not found or not owned by user
     */
    @Transactional(readOnly = true)
    public AIDto.ConversationDetail getConversation(Long userId, Long conversationId) {
        log.debug("Fetching conversation {} for user {}", conversationId, userId);

        AIConversation conversation =
                conversationRepository
                        .findByIdAndUser_Id(conversationId, userId)
                        .orElseThrow(
                                () ->
                                        new ResourceNotFoundException(
                                                "Conversation not found: " + conversationId));

        return toConversationDetail(conversation);
    }

    /**
     * Deletes a conversation.
     *
     * @param userId User ID (for ownership verification)
     * @param conversationId Conversation ID to delete
     * @throws ResourceNotFoundException if conversation not found or not owned by user
     */
    public void deleteConversation(Long userId, Long conversationId) {
        log.info("Deleting conversation {} for user {}", conversationId, userId);

        AIConversation conversation =
                conversationRepository
                        .findByIdAndUser_Id(conversationId, userId)
                        .orElseThrow(
                                () ->
                                        new ResourceNotFoundException(
                                                "Conversation not found: " + conversationId));

        conversationRepository.delete(conversation);
    }

    /**
     * Checks if the AI provider service is available.
     *
     * @return true if available, false otherwise
     */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public boolean isAIProviderAvailable() {
        // Same SecurityContextHolder caveat as askQuestion() above: no reactive operator here
        // reads SecurityContextHolder, so blocking on the servlet thread is safe.
        Boolean result = aiProvider.isAvailable().block(java.time.Duration.ofSeconds(4));
        return Boolean.TRUE.equals(result);
    }

    // ===========================
    // Private Helper Methods
    // ===========================

    private AIConversation loadOrCreateConversation(Long userId, Long conversationId) {
        if (conversationId != null) {
            AIConversation existing =
                    conversationRepository
                            .findByIdAndUser_Id(conversationId, userId)
                            .orElseThrow(
                                    () ->
                                            new ResourceNotFoundException(
                                                    "Conversation not found: " + conversationId));
            // Do not mutate an entity retained by OpenEntityManagerInView across inference.
            return AIConversation.builder()
                    .id(existing.getId())
                    .version(existing.getVersion())
                    .user(existing.getUser())
                    .messages(existing.getMessages())
                    .title(existing.getTitle())
                    .createdAt(existing.getCreatedAt())
                    .updatedAt(existing.getUpdatedAt())
                    .build();
        } else {
            // Create new conversation
            User user =
                    userRepository
                            .findById(userId)
                            .orElseThrow(
                                    () ->
                                            new ResourceNotFoundException(
                                                    "User not found: " + userId));

            AIConversation conversation =
                    AIConversation.builder().user(user).messages("[]").build();

            return conversation;
        }
    }

    private void saveConversationMessages(
            AIConversation conversation,
            List<AIDto.Message> messages,
            String question,
            AIDto.Message reply) {
        // Add user message
        messages.add(
                AIDto.Message.builder()
                        .role("user")
                        .content(question)
                        .timestamp(LocalDateTime.now())
                        .build());

        // Add assistant message
        reply.setRole("assistant");
        reply.setTimestamp(LocalDateTime.now());
        messages.add(reply);

        writeMessages(conversation, messages);
    }

    private void writeMessages(AIConversation conversation, List<AIDto.Message> messages) {
        try {
            conversation.setMessages(objectMapper.writeValueAsString(messages));

        } catch (JsonProcessingException e) {
            log.error("Failed to save conversation messages: {}", e.getMessage());
            throw new RuntimeException("Failed to save conversation", e);
        }
    }

    /**
     * Commit the versioned claim before using a tool. Retries and concurrent clicks cannot reuse
     * it.
     */
    private void claimDecision(
            AIConversation conversation,
            List<AIDto.Message> history,
            AIDto.ChatRequest request,
            Locale locale) {
        if (history.size() < 2
                || (request.getSearchDecision() != null && request.getEditDecision() != null)
                || !"user".equals(history.get(history.size() - 2).getRole())
                || !request.getQuestion().equals(history.get(history.size() - 2).getContent())) {
            throw expiredReview();
        }
        AIDto.Message pending = history.getLast();
        if (!"assistant".equals(pending.getRole())) throw expiredReview();
        if (request.getEditDecision() != null) {
            validateEditDecision(pending, request.getEditDecision());
            request.setPendingEdit(pending.getEditReview());
            // Only a full-context lookup can produce an edit preview.
            request.setIncludeFullContext(true);
        } else {
            AIDto.SearchDecision decision = request.getSearchDecision();
            if (pending.getSearchReview() == null
                    || pending.getSearchContext() == null
                    || !pending.getSearchReview().id().equals(decision.id())) throw expiredReview();
            if (decision.query() != null) new WebSearchQuery(decision.query());
            request.setIncludeFullContext(pending.getSearchReview().fullContext());
        }
        request.setEditContext(pending.getEditContext());
        request.setSearchContext(pending.getSearchContext());
        request.setPriorActivity(pending.getActivity());
        closeReview(pending, locale);
        writeMessages(conversation, history);
        conversation.setVersion(conversationWriter.save(conversation).getVersion());
        history.removeLast();
        history.removeLast();
    }

    private void validateEditDecision(AIDto.Message message, AIDto.EditDecision decision) {
        if (message.getEditReview() == null
                || !message.getEditReview().id().equals(decision.id())
                || decision.scope() == null
                || message.getEditContext() == null
                || message.getEditContext().arguments() == null
                || message.getActivity() == null
                || message.getActivity().isEmpty()
                || !EditTransactionTool.NAME.equals(message.getActivity().getLast().tool())
                || !"pending".equals(message.getActivity().getLast().status()))
            throw expiredReview();
    }

    private OptimisticLockingFailureException expiredReview() {
        return new OptimisticLockingFailureException("This chat review is no longer pending");
    }

    private boolean isReview(AIDto.Message message) {
        return message.getSearchReview() != null || message.getEditReview() != null;
    }

    private String reviewText(AIDto.Message message, Locale locale) {
        return messageSource.getMessage(
                message.getEditReview() == null ? "ai.search.review" : "ai.edit.review",
                null,
                locale);
    }

    private void closeReview(AIDto.Message message, Locale locale) {
        boolean edit = message.getEditReview() != null;
        if (edit && message.getActivity() != null)
            message.setActivity(
                    message.getActivity().stream()
                            .filter(step -> !"pending".equals(step.status()))
                            .toList());
        message.setEditReview(null);
        message.setEditContext(null);
        message.setSearchReview(null);
        message.setSearchContext(null);
        message.setContent(
                messageSource.getMessage(
                        edit ? "ai.edit.review.closed" : "ai.search.review.closed", null, locale));
    }

    private List<AIDto.Message> parseMessages(String messagesJson) {
        try {
            if (messagesJson == null
                    || messagesJson.trim().isEmpty()
                    || messagesJson.equals("[]")) {
                return new ArrayList<>();
            }
            return objectMapper.readValue(messagesJson, MESSAGES_TYPE);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Could not read saved conversation history", e);
        }
    }

    private String generateConversationTitle(String firstQuestion) {
        // Generate title from first question (max 200 chars)
        String title = firstQuestion.trim();
        if (title.length() > 200) {
            title = title.substring(0, 197) + "...";
        }
        return title;
    }

    private AIDto.ChatResponse buildChatResponse(AIConversation conversation, AIDto.Message reply) {
        return AIDto.ChatResponse.builder()
                .response(reply.getContent())
                .valuations(reply.getValuations())
                .activity(reply.getActivity())
                .searchReview(reply.getSearchReview())
                .editReview(reply.getEditReview())
                .conversationId(conversation.getId())
                .timestamp(LocalDateTime.now())
                .tokenCount(estimateTokenCount(reply.getContent()))
                .build();
    }

    private AIDto.ConversationSummary toConversationSummary(AIConversation conversation) {
        List<AIDto.Message> messages = parseMessages(conversation.getMessages());

        return AIDto.ConversationSummary.builder()
                .id(conversation.getId())
                .title(conversation.getTitle())
                .messageCount(messages.size())
                .createdAt(conversation.getCreatedAt())
                .updatedAt(conversation.getUpdatedAt())
                .build();
    }

    private AIDto.ConversationDetail toConversationDetail(AIConversation conversation) {
        List<AIDto.Message> messages = parseMessages(conversation.getMessages());

        for (AIDto.Message message : messages) {
            if (isReview(message))
                message.setContent(reviewText(message, LocaleContextHolder.getLocale()));
            message.setEditContext(null);
            message.setSearchContext(null);
        }
        return AIDto.ConversationDetail.builder()
                .id(conversation.getId())
                .title(conversation.getTitle())
                .messages(messages)
                .createdAt(conversation.getCreatedAt())
                .updatedAt(conversation.getUpdatedAt())
                .build();
    }

    private Integer estimateTokenCount(String text) {
        // Rough estimation: ~4 characters per token
        return text.length() / 4;
    }
}
