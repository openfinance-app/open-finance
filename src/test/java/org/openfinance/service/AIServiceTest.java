package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.assertj.core.api.Assertions.tuple;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.AIDto;
import org.openfinance.entity.AIConversation;
import org.openfinance.entity.User;
import org.openfinance.entity.UserSettings;
import org.openfinance.exception.ResourceNotFoundException;
import org.openfinance.repository.AIConversationRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.repository.UserSettingsRepository;
import org.openfinance.service.ai.AIProvider;
import org.openfinance.service.ai.AIProviderException;
import org.openfinance.service.ai.AgentTools;
import org.openfinance.service.ai.AttachmentReader;
import org.openfinance.service.ai.ChatInput;
import org.openfinance.service.ai.ConversationLedger;
import org.openfinance.service.ai.FinancialContextBuilder;
import org.openfinance.service.ai.LedgerChatAgent;
import org.openfinance.service.ai.LedgerQuery;
import org.openfinance.service.ai.WebSearchQuery;
import org.springframework.context.MessageSource;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

/**
 * Unit tests for AIService Task 11.1.7c: Write AIService unit tests
 *
 * <p>Tests cover: - askQuestion with new and existing conversations - streamQuestion with real-time
 * response - listConversations - getConversation - deleteConversation - isAvailable health check -
 * Error handling and edge cases
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("AIService Tests")
class AIServiceTest {

    @Mock private AIProvider aiProvider;
    @Mock private AIConversationWriter conversationWriter;

    @org.mockito.Spy
    private org.openfinance.service.ai.AIRequestLimits requestLimits =
            new org.openfinance.service.ai.AIRequestLimits();

    private org.openfinance.service.ai.AIContextBudget contextBudget;

    @Mock private FinancialContextBuilder contextBuilder;

    @Mock private AIConversationRepository conversationRepository;

    @Mock private UserRepository userRepository;

    @Mock private UserSettingsRepository userSettingsRepository;

    @Mock private MessageSource messageSource;

    @org.mockito.Spy
    private ObjectMapper objectMapper = new ObjectMapper().findAndRegisterModules();

    @Mock private OperationHistoryService operationHistoryService;

    @InjectMocks private AIService aiService;

    private Long userId;
    private User testUser;

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.NullAndEmptySource
    @org.junit.jupiter.params.provider.ValueSource(strings = {" ", "[]"})
    void emptyLegacyConversationsHaveNoInventedMessages(String messages) {
        AIConversation conversation =
                AIConversation.builder()
                        .id(42L)
                        .user(testUser)
                        .title("Empty")
                        .messages(messages)
                        .build();
        when(conversationRepository.findByIdAndUser_Id(42L, userId))
                .thenReturn(Optional.of(conversation));
        assertThat(aiService.getConversation(userId, 42L).getMessages()).isEmpty();
        verifyNoInteractions(aiProvider, conversationWriter);
    }

    @Test
    void unresolvedAccountQuestionsCanBeDiscussedAndPersistABoundedTitleInTheDefaultLocale() {
        UserSettings settings = new UserSettings();
        settings.setLanguage(null);
        when(userSettingsRepository.findByUserId(userId)).thenReturn(Optional.of(settings));
        when(contextBuilder.lookup(eq(userId), eq(Locale.ENGLISH), any(), eq(false)))
                .thenReturn(
                        new ConversationLedger(
                                "[CLARIFICATION] Which account should I use?", List.of()));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Which account should I use?"));
        String question = "What is my balance in " + "Example ".repeat(30).trim();
        AIDto.ChatResponse response =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .question(question)
                                .includeFullContext(false)
                                .build());
        assertThat(response.getResponse()).isEqualTo("Which account should I use?");
        verify(aiProvider, times(2)).sendStructuredPrompt(eq(question), anyString(), any());
        ArgumentCaptor<AIConversation> saved = ArgumentCaptor.forClass(AIConversation.class);
        verify(conversationWriter).save(saved.capture());
        assertThat(saved.getValue().getTitle()).isEqualTo(question.substring(0, 197) + "...");
        assertThat(saved.getValue().getMessages()).contains("Which account should I use?");
    }

    @Test
    void modelCanChooseAnotherToolAfterReadingTheFirstResult() {
        when(aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenAnswer(
                        inv -> {
                            String context = inv.getArgument(1);
                            if (context.contains("14.50 EUR")) return Mono.just(selection("none"));
                            if (context.contains("Example Utility"))
                                return Mono.just(
                                        "{\"focus\":\"recurring_bills\",\"period\":\"current\",\"subject\":\"Example Utility\"}");
                            return Mono.just(selection("insights"));
                        });
        when(contextBuilder.lookup(eq(userId), any(), any(), eq(true)))
                .thenAnswer(
                        inv -> {
                            LedgerQuery query = inv.getArgument(2);
                            return new ConversationLedger(
                                    query.subject() == null
                                            ? "Saved alert for Example Utility"
                                            : "Example Utility costs 14.50 EUR per month",
                                    List.of());
                        });
        when(aiProvider.chat(any()))
                .thenAnswer(
                        inv -> {
                            ChatInput input = inv.getArgument(0);
                            assertThat(input.instructions())
                                    .contains("Saved alert for Example Utility", "14.50 EUR");
                            return Mono.just("The flagged bill costs 14.50 EUR per month.");
                        });
        assertThat(
                        aiService
                                .askQuestion(
                                        userId,
                                        AIDto.ChatRequest.builder()
                                                .question("What is the bill behind my alert?")
                                                .includeFullContext(true)
                                                .build())
                                .getResponse())
                .contains("14.50 EUR");
        verify(contextBuilder, times(2)).lookup(eq(userId), any(), any(), eq(true));
    }

    @Test
    void parallelNativeCallsRespectTheLimitAndDeduplicateEquivalentCalendarPeriods() {
        LedgerChatAgent agent =
                new LedgerChatAgent(
                        aiProvider,
                        contextBudget,
                        contextBuilder,
                        objectMapper,
                        requestLimits,
                        org.mockito.Mockito.mock(TransactionEditService.class),
                        org.mockito.Mockito.mock(AttachmentReader.class));
        org.springframework.test.util.ReflectionTestUtils.setField(agent, "maxToolCalls", 3);
        when(aiProvider.supportsToolChat()).thenReturn(true);
        List<AgentTools.Call> calls =
                List.of(
                        new AgentTools.Call("a", "spending", "{\"month\":\"2026-03-01\"}"),
                        new AgentTools.Call(
                                "b", "spending", "{\"period\":\"2026-03-01/2026-03-31\"}"),
                        new AgentTools.Call("c", "insights", "{}"),
                        new AgentTools.Call("d", "holdings", "{}"));
        when(aiProvider.toolChat(any(), anyList(), anyInt()))
                .thenReturn(Mono.just(new AgentTools.Step(calls, List.of())));
        when(contextBuilder.lookup(anyLong(), any(), any(), anyBoolean()))
                .thenReturn(new ConversationLedger("Observed records", List.of()));
        when(aiProvider.chat(any()))
                .thenAnswer(
                        inv -> {
                            ChatInput input = inv.getArgument(0);
                            assertThat(input.instructions())
                                    .contains(
                                            "2026-03-01/2026-03-31",
                                            "Observed records",
                                            "Lookup stopped")
                                    .doesNotContain("holdings current");
                            return Mono.just("A partial answer from the records.");
                        });
        assertThat(
                        agent.answer(
                                        userId,
                                        AIDto.ChatRequest.builder()
                                                .question("Compare my finances")
                                                .includeFullContext(true)
                                                .build(),
                                        Locale.ENGLISH,
                                        "Use recorded facts.",
                                        List.of(),
                                        2,
                                        requestLimits.deadline())
                                .getContent())
                .contains("partial");
        verify(contextBuilder, times(2)).lookup(eq(userId), any(), any(), eq(true));
    }

    @Test
    void reviewsSuggestedNamesBeforeAskingUserForDetails() {
        when(aiProvider.supportsToolChat()).thenReturn(true);
        AgentTools.Call first =
                new AgentTools.Call("first", "recurring_bills", "{\"subject\":\"low-balance\"}");
        when(aiProvider.toolChat(any(), anyList(), anyInt()))
                .thenReturn(
                        Mono.just(new AgentTools.Step(List.of(first), List.of())),
                        Mono.just(ollamaText("Please supply the payee.")));
        when(contextBuilder.lookup(eq(userId), any(), any(), eq(true)))
                .thenReturn(
                        new ConversationLedger(
                                "0 matching. Available names include Example Utility.",
                                List.of(),
                                List.of()),
                        new ConversationLedger("Example Utility costs 14.50 EUR.", List.of()));
        when(aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenReturn(
                        Mono.just(
                                "{\"focus\":\"recurring_bills\",\"period\":\"current\",\"subject\":\"Example Utility\"}"),
                        Mono.just(selection("none")));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Example Utility costs 14.50 EUR."));
        AIDto.ChatResponse response =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .question("How much is the utility bill?")
                                .includeFullContext(true)
                                .build());
        assertThat(response.getResponse()).isEqualTo("Example Utility costs 14.50 EUR.");
        verify(contextBuilder, times(2)).lookup(eq(userId), any(), any(), eq(true));
    }

    @Test
    void textOnlyToolCallForHelloIsNeverShownOrSaved() {
        String invocation = "{\"name\":\"greeting\",\"parameters\":{}}";
        when(aiProvider.supportsToolChat()).thenReturn(true);
        when(aiProvider.toolChat(any(), anyList(), anyInt()))
                .thenReturn(Mono.just(ollamaText(invocation)));
        when(aiProvider.sendStructuredPrompt(eq("Hello"), anyString(), any()))
                .thenReturn(Mono.just(selection("none")));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Hello! How can I help?"));

        AIDto.ChatResponse reply =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .question("Hello")
                                .includeFullContext(true)
                                .build());

        assertThat(reply.getResponse()).isEqualTo("Hello! How can I help?");
        verifyNoInteractions(contextBuilder);
        ArgumentCaptor<AIConversation> saved = ArgumentCaptor.forClass(AIConversation.class);
        verify(conversationWriter).save(saved.capture());
        assertThat(saved.getValue().getMessages())
                .contains("Hello! How can I help?")
                .doesNotContain("greeting");
    }

    @Test
    void ollamaCanChooseToReplyInTheOrdinaryChatChannel() throws Exception {
        AgentTools.Step choice =
                AgentTools.step(
                        AgentTools.Wire.OLLAMA,
                        objectMapper.readTree(
                                """
                {"done":true,"message":{"role":"assistant","content":"","tool_calls":[
                  {"function":{"name":"answer_without_lookup","arguments":{}}}
                ]}}
                """));
        when(aiProvider.supportsToolChat()).thenReturn(true);
        when(aiProvider.toolChat(any(), anyList(), anyInt())).thenReturn(Mono.just(choice));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Bonjour ! Comment allez-vous ?"));
        AIDto.ChatResponse reply =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .question("Bonjour")
                                .includeFullContext(true)
                                .build());
        assertThat(reply.getResponse()).isEqualTo("Bonjour ! Comment allez-vous ?");
        verify(aiProvider)
                .chat(argThat(input -> input.turns().getLast().content().equals("Bonjour")));
        verify(aiProvider, never()).sendStructuredPrompt(anyString(), anyString(), any());
        verifyNoInteractions(contextBuilder);
    }

    @Test
    void highestBalanceAfterHelloUsesAccountRecordsEvenWhenToolTextIsMalformed() throws Exception {
        org.springframework.test.util.ReflectionTestUtils.setField(
                aiService, "maxHistoryMessages", 10);
        String question = "Which account has the highest balance?";
        String misplacedCall =
                "{\"name\":\"accounts\",\"parameters{\"purpose\":\""
                        + question
                        + "\",\"subject\":\"\"}}";
        AIConversation history = createConversation(18L, userId, "Hello");
        history.setMessages(
                """
                [{"role":"user","content":"Hello"},{"role":"assistant","content":"Hello. How can I assist you with your ledger today?"}]
                """);
        when(conversationRepository.findByIdAndUser_Id(18L, userId))
                .thenReturn(Optional.of(history));
        when(aiProvider.supportsToolChat()).thenReturn(true);
        when(aiProvider.toolChat(any(), anyList(), anyInt()))
                .thenReturn(Mono.just(ollamaText(misplacedCall)));
        when(aiProvider.sendStructuredPrompt(eq(question), anyString(), any()))
                .thenReturn(Mono.just(selection("accounts")), Mono.just(selection("none")));
        when(contextBuilder.lookup(eq(userId), any(), any(), eq(true)))
                .thenReturn(
                        new ConversationLedger(
                                "Willow: 735.24 EUR (highest balance)\nOak: 100.00 EUR",
                                List.of()));
        String answer = "Willow has the highest balance at 735.24 EUR.";
        when(aiProvider.chat(any()))
                .thenAnswer(
                        inv -> {
                            ChatInput input = inv.getArgument(0);
                            assertThat(input.instructions())
                                    .contains("Willow: 735.24 EUR", "Oak: 100.00 EUR");
                            assertThat(input.turns())
                                    .extracting(ChatInput.Turn::content)
                                    .containsExactly(
                                            "Hello",
                                            "Hello. How can I assist you with your ledger today?",
                                            question);
                            return Mono.just(answer);
                        });

        AIDto.ChatResponse reply =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .conversationId(18L)
                                .question(question)
                                .includeFullContext(true)
                                .build());

        assertThat(reply.getResponse()).isEqualTo(answer);
        assertThat(reply.getActivity())
                .anyMatch(step -> "accounts".equals(step.tool()) && "done".equals(step.status()));
        verify(contextBuilder)
                .lookup(
                        eq(userId),
                        any(),
                        argThat(q -> q.focus() == LedgerQuery.Section.ACCOUNTS),
                        eq(true));
        ArgumentCaptor<AIConversation> saved = ArgumentCaptor.forClass(AIConversation.class);
        verify(conversationWriter).save(saved.capture());
        assertThat(saved.getValue().getId()).isEqualTo(18L);
        assertThat(
                        objectMapper
                                .readTree(saved.getValue().getMessages())
                                .get(3)
                                .path("content")
                                .asText())
                .isEqualTo(answer);
    }

    @Test
    void aTextOnlyInvocationLeavesToolSelectionToTheModel() {
        when(aiProvider.supportsToolChat()).thenReturn(true);
        when(aiProvider.toolChat(any(), anyList(), anyInt()))
                .thenReturn(Mono.just(ollamaText("{\"name\":\"accounts\",\"parameters\":{}}")));
        when(aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenReturn(Mono.just(selection("recurring_bills")), Mono.just(selection("none")));
        when(contextBuilder.lookup(anyLong(), any(), any(), anyBoolean()))
                .thenReturn(new ConversationLedger("Internet bill: 24.00 EUR", List.of()));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Your internet bill is 24.00 EUR."));

        AIDto.ChatResponse reply =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .question("How much is my internet bill?")
                                .includeFullContext(true)
                                .build());

        assertThat(reply.getResponse()).isEqualTo("Your internet bill is 24.00 EUR.");
        ArgumentCaptor<LedgerQuery> query = ArgumentCaptor.forClass(LedgerQuery.class);
        verify(contextBuilder).lookup(eq(userId), any(), query.capture(), eq(true));
        assertThat(query.getValue().focus()).isEqualTo(LedgerQuery.Section.RECURRING_BILLS);
    }

    @Test
    void retriesAToolEnvelopeInFinalTextWithTheRecordedEvidence() {
        when(contextBuilder.lookup(anyLong(), any(), any(), anyBoolean()))
                .thenReturn(new ConversationLedger("Savings: 240.00 EUR", List.of()));
        when(aiProvider.chat(any()))
                .thenReturn(
                        Mono.just("```json\n{\"name\":\"accounts\",\"arguments\":{}}\n```"),
                        Mono.just("You have 240.00 EUR in savings."));
        AIDto.ChatResponse result =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .question("And my savings?")
                                .includeFullContext(true)
                                .build());
        assertThat(result.getResponse()).isEqualTo("You have 240.00 EUR in savings.");
        ArgumentCaptor<ChatInput> inputs = ArgumentCaptor.forClass(ChatInput.class);
        verify(aiProvider, times(2)).chat(inputs.capture());
        assertThat(inputs.getAllValues())
                .allMatch(
                        i ->
                                i.instructions().contains("240.00 EUR")
                                        && i.turns().getLast().content().equals("And my savings?"));
    }

    @Test
    void repeatedlyMalformedRepliesEndWithoutSavingAProtocolMessage() {
        when(aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenReturn(Mono.just(selection("none")));
        when(aiProvider.chat(any()))
                .thenReturn(
                        Mono.just(
                                "{\"tool_calls\":[{\"function\":{\"name\":\"anything\",\"arguments\":\"{}\"}}]}"));
        assertThatThrownBy(
                        () ->
                                aiService.askQuestion(
                                        userId,
                                        AIDto.ChatRequest.builder().question("Bonjour").build()))
                .isInstanceOf(org.openfinance.service.ai.AIProviderException.class);
        verify(aiProvider, times(2)).chat(any());
        verifyNoInteractions(conversationWriter, contextBuilder);
    }

    @Test
    void nativeToolRejectionKeepsAdaptiveLookupsAvailable() {
        when(aiProvider.supportsToolChat()).thenReturn(true);
        when(aiProvider.toolChat(any(), anyList(), anyInt()))
                .thenReturn(Mono.error(new AgentTools.Unsupported()));
        when(aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenReturn(
                        Mono.just(selection("insights")),
                        Mono.just(selection("recurring_bills")),
                        Mono.just(selection("none")));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Here are the records."));
        aiService.askQuestion(
                userId,
                AIDto.ChatRequest.builder()
                        .question("Tell me about bills behind my saved alerts")
                        .includeFullContext(true)
                        .build());
        verify(contextBuilder, times(2)).lookup(eq(userId), any(), any(), eq(true));
        verify(aiProvider, times(3)).sendStructuredPrompt(anyString(), anyString(), any());
    }

    private static AgentTools.Step ollamaText(String content) {
        ObjectNode response = JsonNodeFactory.instance.objectNode().put("done", true);
        response.putObject("message").put("role", "assistant").put("content", content);
        return AgentTools.step(AgentTools.Wire.OLLAMA, response);
    }

    private static String selection(String focus) {
        return "{\"focus\":\"" + focus + "\",\"period\":\"current\",\"subject\":\"\"}";
    }

    @Test
    void invalidDateSelectionLetsTheModelAskForClarificationWithoutSubstitutingAnotherPeriod() {
        when(aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenReturn(
                        Mono.just(
                                "{\"focus\":\"spending\",\"period\":\"2025-02-30/2025-03-01\",\"subject\":\"\"}"));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Which dates would you like to review?"));
        var reply =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder().question("What about that period?").build());
        assertThat(reply.getResponse()).isEqualTo("Which dates would you like to review?");
        verifyNoInteractions(contextBuilder);
        verify(aiProvider)
                .chat(argThat(input -> input.instructions().contains("could not be resolved")));
    }

    @ParameterizedTest
    @ValueSource(strings = {"approve", "skip", "strict", "malformed", "sensitive", "unavailable"})
    void requiresAndConsumesOneSearchDecision(String mode) throws Exception {
        String question =
                mode.equals("strict")
                        ? "Bank X advertised rates?"
                        : "What rate does my bank offer?";
        String privateQuery = "Example Bank current rate";
        boolean strict = mode.equals("strict");
        when(userSettingsRepository.findByUserId(userId))
                .thenReturn(Optional.of(UserSettings.builder().reviewWebSearches(strict).build()));
        when(aiProvider.sendStructuredPrompt(eq(question), anyString(), any()))
                .thenAnswer(
                        inv -> {
                            String instructions = inv.getArgument(1);
                            if (instructions.startsWith("Draft one minimal")) {
                                return Mono.just(
                                        switch (mode) {
                                            case "strict" -> "{\"automatic\":true,\"query\":\"Bank X advertised rates\"}";
                                            case "malformed" -> "{\"automatic\":\"true\"}";
                                            case "sensitive" -> "{\"automatic\":true,\"query\":\"balance €180000\"}";
                                            default -> "{\"automatic\":false,\"query\":\"\"}";
                                        });
                            }
                            return Mono.just(
                                    "{\"focus\":\"web_search\",\"subject\":\""
                                            + privateQuery
                                            + "\"}");
                        });
        AIConversation saved = createConversation(42L, userId, "Rates");
        saved.setMessages("[]");
        when(conversationRepository.findByIdAndUser_Id(42L, userId)).thenReturn(Optional.of(saved));
        when(conversationWriter.save(any()))
                .thenAnswer(
                        inv -> {
                            AIConversation change = inv.getArgument(0);
                            saved.setMessages(change.getMessages());
                            saved.setVersion(saved.getVersion() + 1);
                            return saved;
                        });
        AIDto.ChatRequest request =
                AIDto.ChatRequest.builder().question(question).conversationId(42L).build();
        AIDto.SearchReview review = aiService.askQuestion(userId, request).getSearchReview();
        assertThat(review.query()).isEqualTo(strict ? "Bank X advertised rates" : privateQuery);
        assertThat(aiService.getConversation(userId, 42L).getMessages().getLast().getSearchReview())
                .isEqualTo(review);
        verify(aiProvider, never()).searchWeb(any());
        String edited = mode.equals("skip") ? null : "Edited public terms";
        request.setSearchDecision(
                new AIDto.SearchDecision(java.util.UUID.randomUUID(), edited, null));
        assertThatThrownBy(() -> aiService.askQuestion(userId, request))
                .isInstanceOf(org.springframework.dao.OptimisticLockingFailureException.class);
        request.setSearchDecision(new AIDto.SearchDecision(review.id(), edited, null));
        if (edited != null)
            when(aiProvider.searchWeb(any()))
                    .thenAnswer(
                            inv -> {
                                assertThat(saved.getMessages())
                                        .doesNotContain(review.id().toString());
                                if (mode.equals("unavailable"))
                                    return Mono.error(
                                            new org.openfinance.service.ai.AIProviderException(
                                                    "fixture", "offline"));
                                return Mono.just("https://example.test/rate");
                            });
        when(aiProvider.chat(any())).thenReturn(Mono.just("Your comparison"));
        AIDto.ChatResponse reply = aiService.askQuestion(userId, request);
        assertThat(reply.getResponse()).isEqualTo("Your comparison");
        if (mode.equals("unavailable"))
            assertThat(reply.getActivity())
                    .filteredOn(step -> "web_search".equals(step.tool()))
                    .extracting(AIDto.Activity::status)
                    .containsExactly("unavailable");
        assertThat(aiService.getConversation(userId, 42L).getMessages()).hasSize(2);
        assertThatThrownBy(() -> aiService.askQuestion(userId, request))
                .isInstanceOf(org.springframework.dao.OptimisticLockingFailureException.class);
        if (edited == null) verify(aiProvider, never()).searchWeb(any());
        else
            verify(aiProvider, times(1))
                    .searchWeb(new org.openfinance.service.ai.WebSearchQuery(edited));
    }

    @ParameterizedTest
    @ValueSource(strings = {"automatic", "once", "session"})
    void researchesRelatedSourcesWithTheChosenPermissionAndOneAnswer(String mode) {
        boolean review = !mode.equals("automatic");
        String question = "Compare current mortgage rates";
        String topic = review ? "Edited national mortgage rates" : "National mortgage rates";
        String followUp = "Central bank mortgage rate series";
        AIConversation saved = createConversation(42L, userId, "Rates");
        saved.setMessages("[]");
        when(conversationRepository.findByIdAndUser_Id(42L, userId)).thenReturn(Optional.of(saved));
        when(userSettingsRepository.findByUserId(userId))
                .thenReturn(Optional.of(UserSettings.builder().reviewWebSearches(review).build()));
        when(conversationWriter.save(any()))
                .thenAnswer(
                        inv -> {
                            AIConversation change = inv.getArgument(0);
                            saved.setMessages(change.getMessages());
                            return change;
                        });
        when(aiProvider.sendStructuredPrompt(eq(question), anyString(), any()))
                .thenReturn(
                        Mono.just(selection("accounts")),
                        Mono.just("{\"focus\":\"web_search\",\"subject\":\"Private lender loan\"}"),
                        Mono.just("{\"automatic\":true,\"query\":\"National mortgage rates\"}"),
                        Mono.just(
                                "{\"focus\":\"web_search\",\"subject\":\"Private lender current publication\"}"),
                        Mono.just(selection("none")));
        when(aiProvider.sendStructuredPrompt(eq(topic), anyString(), any()))
                .thenAnswer(
                        inv -> {
                            assertThat((String) inv.getArgument(1))
                                    .contains("Bulletin A")
                                    .doesNotContain("Private lender", question);
                            return Mono.just("{\"automatic\":true,\"query\":\"" + followUp + "\"}");
                        });
        when(aiProvider.searchWeb(new WebSearchQuery(topic)))
                .thenReturn(Mono.just("Bulletin A https://example.test/a"));
        when(aiProvider.searchWeb(new WebSearchQuery(followUp)))
                .thenReturn(Mono.just("Bulletin B https://example.test/b"));
        when(aiProvider.chat(any()))
                .thenAnswer(
                        inv -> {
                            assertThat(((ChatInput) inv.getArgument(0)).instructions())
                                    .contains("Bulletin A", "Bulletin B");
                            return Mono.just(
                                    "Your comparison [A](https://example.test/a) and [B](https://example.test/b)");
                        });

        AIDto.ChatRequest request =
                AIDto.ChatRequest.builder().question(question).conversationId(42L).build();
        if (review) {
            AIDto.ChatResponse permission = aiService.askQuestion(userId, request);
            verify(aiProvider, never()).searchWeb(any());
            verify(aiProvider, never()).chat(any());
            assertThat(permission.getSearchReview().query()).isEqualTo("National mortgage rates");
            request.setSearchDecision(
                    objectMapper.convertValue(
                            Map.of(
                                    "id",
                                    permission.getSearchReview().id().toString(),
                                    "query",
                                    topic,
                                    "scope",
                                    mode),
                            AIDto.SearchDecision.class));
        }
        List<List<AIDto.Activity>> updates = new ArrayList<>();
        AIDto.ChatResponse answer = aiService.askQuestion(userId, request, updates::add);
        if (mode.equals("once")) {
            AIDto.SearchReview next =
                    aiService
                            .getConversation(userId, 42L)
                            .getMessages()
                            .getLast()
                            .getSearchReview();
            assertThat(next).isEqualTo(answer.getSearchReview());
            assertThat(next.id()).isNotEqualTo(request.getSearchDecision().id());
            assertThat(next.query()).isEqualTo(followUp);
            verify(aiProvider, times(1)).searchWeb(any());
            verify(aiProvider, never()).chat(any());
            request.setSearchDecision(
                    new AIDto.SearchDecision(next.id(), next.query(), AIDto.SearchScope.ONCE));
            answer = aiService.askQuestion(userId, request, updates::add);
        }
        assertThat(answer.getSearchReview()).isNull();
        assertThat(answer.getResponse()).startsWith("Your comparison").doesNotContain("Bulletin");
        assertThat(
                        updates.stream()
                                .map(List::getLast)
                                .filter(step -> "web_search".equals(step.tool())))
                .extracting(AIDto.Activity::subject, AIDto.Activity::status)
                .containsExactly(
                        tuple(topic, "running"),
                        tuple(topic, "done"),
                        tuple(followUp, "running"),
                        tuple(followUp, "done"));
        assertThat(answer.getActivity()).anyMatch(step -> "accounts".equals(step.tool()));
        List<AIDto.Message> messages = aiService.getConversation(userId, 42L).getMessages();
        assertThat(messages).hasSize(2);
        assertThat(messages.getLast().getContent()).isEqualTo(answer.getResponse());
        assertThat(messages.getLast().getActivity()).isEqualTo(answer.getActivity());
        assertThat(messages.getLast().getSearchContext()).isNull();
        verify(aiProvider, times(2)).searchWeb(any());
        verify(aiProvider).chat(any());
    }

    @Test
    void rewordedSearchUsesApprovedResultsAndFinishesTheQuestion() {
        String question = "What would I be able to borrow?";
        String terms = "public mortgage debt ratio limit 2026";
        String selection =
                "{\"focus\":\"web_search\",\"subject\":\"public mortgage debt ratio 2026\"}";
        when(aiProvider.sendStructuredPrompt(eq(question), anyString(), any()))
                .thenReturn(
                        Mono.just(selection),
                        Mono.just("{\"automatic\":true,\"query\":\"" + terms + "\"}"),
                        Mono.just(
                                "{\"focus\":\"web_search\",\"subject\":\"mortgage debt ratio 2026\"}"),
                        Mono.just(selection("none")));
        when(aiProvider.searchWeb(new WebSearchQuery(terms)))
                .thenReturn(Mono.just("https://example.test/rules"));
        when(aiProvider.chat(any()))
                .thenAnswer(
                        inv -> {
                            assertThat(((ChatInput) inv.getArgument(0)).instructions())
                                    .contains("https://example.test/rules");
                            return Mono.just("See https://example.test/rules");
                        });
        AIDto.ChatResponse reply =
                aiService.askQuestion(
                        userId, AIDto.ChatRequest.builder().question(question).build());
        assertThat(reply.getSearchReview()).isNull();
        assertThat(reply.getResponse()).contains("https://example.test/rules");
        assertThat(reply.getActivity())
                .filteredOn(step -> "web_search".equals(step.tool()))
                .extracting(AIDto.Activity::status)
                .containsExactly("done", "reused");
        verify(aiProvider, times(1)).searchWeb(any());
    }

    @Test
    void nativeCallsResearchFollowUpAndReadLedgerInTheSameRound() {
        String question = "Compare public rates with my own loan";
        AgentTools.Step calls =
                new AgentTools.Step(
                        List.of(
                                new AgentTools.Call(
                                        "first", "web_search", "{\"query\":\"public rates\"}"),
                                new AgentTools.Call(
                                        "follow-up",
                                        "web_search",
                                        "{\"query\":\"specific lender rates\"}"),
                                new AgentTools.Call("accounts", "accounts", "{}")),
                        List.of());
        when(aiProvider.supportsToolChat()).thenReturn(true);
        when(aiProvider.toolChat(any(), anyList(), anyInt()))
                .thenReturn(Mono.just(calls), Mono.just(new AgentTools.Step(List.of(), List.of())));
        when(aiProvider.sendStructuredPrompt(eq(question), startsWith("Draft one minimal"), any()))
                .thenReturn(Mono.just("{\"automatic\":true,\"query\":\"public rates\"}"));
        when(aiProvider.sendStructuredPrompt(eq("public rates"), anyString(), any()))
                .thenReturn(
                        Mono.just(
                                "{\"automatic\":true,\"query\":\"published national rate index\"}"));
        when(aiProvider.searchWeb(new WebSearchQuery("public rates")))
                .thenReturn(Mono.just("https://example.test/rates"));
        when(aiProvider.searchWeb(new WebSearchQuery("published national rate index")))
                .thenReturn(Mono.error(new AIProviderException("test", "offline")));
        when(aiProvider.chat(any()))
                .thenAnswer(
                        inv -> {
                            assertThat(((ChatInput) inv.getArgument(0)).instructions())
                                    .contains("https://example.test/rates", "unavailable");
                            return Mono.just("Available comparison");
                        });
        AIDto.ChatResponse reply =
                aiService.askQuestion(
                        userId, AIDto.ChatRequest.builder().question(question).build());
        assertThat(reply.getResponse()).isEqualTo("Available comparison");
        assertThat(reply.getSearchReview()).isNull();
        assertThat(reply.getActivity())
                .filteredOn(step -> "tool".equals(step.kind()))
                .extracting(AIDto.Activity::tool, AIDto.Activity::status)
                .containsExactly(
                        tuple("web_search", "done"),
                        tuple("web_search", "unavailable"),
                        tuple("accounts", "done"));
        verify(aiProvider, times(2)).searchWeb(any());
    }

    @Test
    void skippingAReopenedReviewAnswersWithEarlierEvidence() {
        AIConversation saved = createConversation(42L, userId, "Comparison");
        saved.setMessages(
                """
                [{"role":"user","content":"Compare rates"},{"role":"assistant","content":"Review the search terms.",
                  "search_review":{"id":"00000000-0000-4000-8000-000000000001","query":"follow up","fullContext":true},
                  "searchContext":{"proposal":"private proposal","completed":[{"proposal":"private original","query":"public rates",
                    "status":"done","evidence":"https://example.test/rates\\nPublished rate summary."}]}}]
                """);
        when(conversationRepository.findByIdAndUser_Id(42L, userId)).thenReturn(Optional.of(saved));
        AIDto.Message shown = aiService.getConversation(userId, 42L).getMessages().getLast();
        assertThat(shown.getContent())
                .doesNotContain("https://example.test/rates", "Published rate summary.", "private");
        assertThat(shown.getSearchReview()).isNotNull();
        assertThat(shown.getSearchContext()).isNull();
        verifyNoInteractions(aiProvider, conversationWriter);
        when(aiProvider.chat(any()))
                .thenAnswer(
                        inv -> {
                            assertThat(((ChatInput) inv.getArgument(0)).instructions())
                                    .contains(
                                            "Published rate summary.",
                                            "skipped further web search");
                            return Mono.just("Based on the earlier source.");
                        });
        AIDto.ChatResponse answer =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .question("Compare rates")
                                .conversationId(42L)
                                .searchDecision(
                                        new AIDto.SearchDecision(
                                                shown.getSearchReview().id(), null, null))
                                .build());
        assertThat(answer.getSearchReview()).isNull();
        assertThat(answer.getResponse()).isEqualTo("Based on the earlier source.");
        verify(aiProvider, never()).searchWeb(any());
    }

    @BeforeEach
    void setUp() {
        userId = 1L;
        lenient()
                .when(messageSource.getMessage(anyString(), isNull(), any(Locale.class)))
                .thenReturn("Use the ledger.");
        lenient()
                .when(aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenAnswer(
                        inv ->
                                Mono.just(
                                        selection(
                                                ((String) inv.getArgument(1)).contains("<ledger>")
                                                        ? "none"
                                                        : "overview")));
        lenient()
                .when(contextBuilder.lookup(anyLong(), any(), any(), anyBoolean()))
                .thenReturn(new ConversationLedger("", List.of()));
        lenient().when(aiProvider.inputTokenBudget()).thenReturn(6144);
        contextBudget =
                new org.openfinance.service.ai.AIContextBudget(
                        aiProvider, new ObjectMapper().findAndRegisterModules());
        org.springframework.test.util.ReflectionTestUtils.setField(
                aiService,
                "chatAgent",
                new LedgerChatAgent(
                        aiProvider,
                        contextBudget,
                        contextBuilder,
                        objectMapper,
                        requestLimits,
                        org.mockito.Mockito.mock(TransactionEditService.class),
                        org.mockito.Mockito.mock(AttachmentReader.class)));
        lenient()
                .when(conversationWriter.save(any()))
                .thenAnswer(
                        invocation -> {
                            AIConversation conversation = invocation.getArgument(0);
                            if (conversation != null && conversation.getId() == null)
                                conversation.setId(1L);
                            return conversation;
                        });

        testUser = User.builder().id(userId).email("test@example.com").username("testuser").build();

        // Mock userRepository to return test user (needed for new conversation
        // creation)
        // Use lenient() because not all tests create new conversations
        lenient().when(userRepository.findById(userId)).thenReturn(Optional.of(testUser));
    }

    @ParameterizedTest
    @ValueSource(strings = {"Hello!", "Hi", "Bonjour 👋", "Good morning", "Merci beaucoup !"})
    void standaloneSocialMessagesReachTheModelWithoutFinancialData(String greeting) {
        org.springframework.test.util.ReflectionTestUtils.setField(
                aiService, "objectMapper", new ObjectMapper().findAndRegisterModules());
        AIConversation conversation = createConversation(42L, userId, "Monthly budget");
        conversation.setMessages(
                "[{\"role\":\"assistant\",\"content\":\"Your balance is 2500 EUR.\"}]");
        when(conversationRepository.findByIdAndUser_Id(42L, userId))
                .thenReturn(Optional.of(conversation));
        when(aiProvider.sendStructuredPrompt(eq(greeting), anyString(), any()))
                .thenReturn(Mono.just(selection("none")));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Hello!"));
        AIDto.ChatResponse response =
                aiService.askQuestion(
                        userId,
                        AIDto.ChatRequest.builder()
                                .conversationId(42L)
                                .question(greeting)
                                .includeFullContext(true)
                                .build());
        assertThat(response.getResponse()).isEqualTo("Hello!");
        ArgumentCaptor<ChatInput> input = ArgumentCaptor.forClass(ChatInput.class);
        verify(aiProvider).chat(input.capture());
        assertThat(input.getValue().turns()).containsExactly(new ChatInput.Turn("user", greeting));
        assertThat(input.getValue().instructions()).doesNotContain("<ledger>");
        ArgumentCaptor<AIConversation> saved = ArgumentCaptor.forClass(AIConversation.class);
        verify(conversationWriter).save(saved.capture());
        assertThat(saved.getValue().getMessages()).contains("2500 EUR", greeting);
        verifyNoInteractions(contextBuilder);
    }

    @Test
    void shouldSendBothRolesFromSavedConversationToProvider() {
        ObjectMapper realMapper = new ObjectMapper().findAndRegisterModules();
        org.springframework.test.util.ReflectionTestUtils.setField(
                aiService, "objectMapper", realMapper);
        org.springframework.test.util.ReflectionTestUtils.setField(
                aiService, "maxHistoryMessages", 2);
        AIConversation conversation =
                AIConversation.builder()
                        .id(42L)
                        .user(testUser)
                        .title("Budget")
                        .messages(
                                "[{\"role\":\"user\",\"content\":\"My target is 500\"},{\"role\":\"assistant\",\"content\":\"We can use that target\"}]")
                        .build();
        when(conversationRepository.findByIdAndUser_Id(42L, userId))
                .thenReturn(Optional.of(conversation));
        when(contextBuilder.lookup(eq(userId), any(Locale.class), any(), eq(false)))
                .thenReturn(new ConversationLedger("Current finances", List.of()));
        when(aiProvider.chat(any())).thenReturn(Mono.just("You set a target of 500."));
        aiService.askQuestion(
                userId,
                AIDto.ChatRequest.builder()
                        .conversationId(42L)
                        .question("What was my target?")
                        .includeFullContext(false)
                        .build());
        ArgumentCaptor<ChatInput> input = ArgumentCaptor.forClass(ChatInput.class);
        verify(aiProvider).chat(input.capture());
        assertThat(input.getValue().instructions())
                .contains("Current finances")
                .doesNotContain("My target is 500");
        assertThat(input.getValue().turns())
                .containsExactly(
                        new ChatInput.Turn("user", "My target is 500"),
                        new ChatInput.Turn("assistant", "We can use that target"),
                        new ChatInput.Turn("user", "What was my target?"));
    }

    @Test
    void retainsAllTwelveExchangesWhileOnlySendingRecentHistory() throws Exception {
        org.springframework.test.util.ReflectionTestUtils.setField(
                aiService, "maxHistoryMessages", 1);
        java.util.concurrent.atomic.AtomicReference<AIConversation> stored =
                new java.util.concurrent.atomic.AtomicReference<>();
        when(conversationWriter.save(any()))
                .thenAnswer(
                        inv -> {
                            AIConversation conversation = inv.getArgument(0);
                            conversation.setId(42L);
                            stored.set(conversation);
                            return conversation;
                        });
        when(conversationRepository.findByIdAndUser_Id(42L, userId))
                .thenAnswer(inv -> Optional.ofNullable(stored.get()));
        when(contextBuilder.lookup(eq(userId), any(Locale.class), any(), eq(false)))
                .thenReturn(new ConversationLedger("Context", List.of()));
        when(aiProvider.chat(any())).thenReturn(Mono.just("Acknowledged"));
        for (int turn = 0; turn < 12; turn++) {
            aiService.askQuestion(
                    userId,
                    AIDto.ChatRequest.builder()
                            .question("Turn " + turn)
                            .conversationId(turn == 0 ? null : 42L)
                            .includeFullContext(false)
                            .build());
        }
        assertThat(aiService.getConversation(userId, 42L).getMessages()).hasSize(24);
        assertThat(aiService.getConversation(userId, 42L).getMessages().getFirst().getContent())
                .isEqualTo("Turn 0");
        ArgumentCaptor<ChatInput> inputs = ArgumentCaptor.forClass(ChatInput.class);
        verify(aiProvider, times(12)).chat(inputs.capture());
        assertThat(inputs.getValue().turns())
                .extracting(ChatInput.Turn::content)
                .containsExactly("Turn 10", "Acknowledged", "Turn 11");
    }

    @Nested
    @DisplayName("askQuestion Tests")
    class AskQuestionTests {

        @Test
        @DisplayName("should ask question with new conversation")
        void shouldAskQuestionWithNewConversation() {
            // Given
            AIDto.ChatRequest request =
                    AIDto.ChatRequest.builder()
                            .question("What is my net worth?")
                            .includeFullContext(true)
                            .conversationId(null)
                            .build();

            String context = "=== FINANCIAL SUMMARY ===\nNet Worth: $45,000.00";
            String aiResponse = "Here is your financial summary.";

            when(contextBuilder.lookup(eq(userId), any(Locale.class), any(), eq(true)))
                    .thenReturn(new ConversationLedger(context, List.of()));
            when(aiProvider.chat(any())).thenReturn(Mono.just(aiResponse));
            when(conversationWriter.save(any(AIConversation.class)))
                    .thenAnswer(
                            invocation -> {
                                AIConversation conv = invocation.getArgument(0);
                                conv.setId(1L);
                                return conv;
                            });

            // When
            AIDto.ChatResponse response = aiService.askQuestion(userId, request);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getResponse()).isEqualTo(aiResponse);
            assertThat(response.getConversationId()).isNotNull();

            verify(contextBuilder).lookup(eq(userId), any(Locale.class), any(), eq(true));
            verify(aiProvider)
                    .chat(
                            argThat(
                                    input ->
                                            context.lines().allMatch(input.instructions()::contains)
                                                    && input.turns()
                                                            .getLast()
                                                            .content()
                                                            .equals("What is my net worth?")));
            verify(conversationWriter, atLeastOnce()).save(any(AIConversation.class));
        }

        @Test
        @DisplayName("should ask question with existing conversation")
        void shouldAskQuestionWithExistingConversation() {
            // Given
            Long conversationId = 1L;
            AIDto.ChatRequest request =
                    AIDto.ChatRequest.builder()
                            .question("Show me my expenses")
                            .includeFullContext(false)
                            .conversationId(conversationId)
                            .build();

            AIConversation existingConversation =
                    createConversation(conversationId, userId, "My Finances");
            String context = "=== QUICK SUMMARY ===\nNet Worth: $45,000";
            String aiResponse = "Here are your expenses...";

            when(conversationRepository.findByIdAndUser_Id(conversationId, userId))
                    .thenReturn(Optional.of(existingConversation));
            when(contextBuilder.lookup(eq(userId), any(Locale.class), any(), eq(false)))
                    .thenReturn(new ConversationLedger(context, List.of()));
            when(aiProvider.chat(any())).thenReturn(Mono.just(aiResponse));

            // When
            AIDto.ChatResponse response = aiService.askQuestion(userId, request);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getResponse()).isEqualTo(aiResponse);
            assertThat(response.getConversationId()).isEqualTo(conversationId);

            verify(contextBuilder).lookup(eq(userId), any(Locale.class), any(), eq(false));
            verify(aiProvider)
                    .chat(
                            argThat(
                                    input ->
                                            context.lines().allMatch(input.instructions()::contains)
                                                    && input.turns()
                                                            .getLast()
                                                            .content()
                                                            .equals("Show me my expenses")));
        }

        @Test
        @DisplayName("should handle Ollama error gracefully")
        void shouldHandleOllamaError() {
            // Given
            AIDto.ChatRequest request =
                    AIDto.ChatRequest.builder()
                            .question("Test question")
                            .includeFullContext(true)
                            .build();

            when(contextBuilder.lookup(eq(userId), any(Locale.class), any(), eq(true)))
                    .thenReturn(new ConversationLedger("context", List.of()));
            when(aiProvider.chat(any()))
                    .thenReturn(Mono.error(new RuntimeException("Ollama service unavailable")));

            // When / Then
            assertThatThrownBy(() -> aiService.askQuestion(userId, request))
                    .isInstanceOf(RuntimeException.class);
        }

        @Test
        @DisplayName("should generate conversation title for first message")
        void shouldGenerateConversationTitleForFirstMessage() {
            // Given
            AIDto.ChatRequest request =
                    AIDto.ChatRequest.builder()
                            .question("What are my investment options for retirement planning?")
                            .includeFullContext(true)
                            .build();

            when(contextBuilder.lookup(eq(userId), any(Locale.class), any(), eq(true)))
                    .thenReturn(new ConversationLedger("context", List.of()));
            when(aiProvider.chat(any())).thenReturn(Mono.just("Response"));

            ArgumentCaptor<AIConversation> conversationCaptor =
                    ArgumentCaptor.forClass(AIConversation.class);
            when(conversationWriter.save(conversationCaptor.capture()))
                    .thenAnswer(
                            invocation -> {
                                AIConversation conv = invocation.getArgument(0);
                                conv.setId(1L);
                                return conv;
                            });

            // When
            AIDto.ChatResponse response = aiService.askQuestion(userId, request);

            // Then
            assertThat(response).isNotNull();

            List<AIConversation> savedConversations = conversationCaptor.getAllValues();
            assertThat(savedConversations).isNotEmpty();

            // Find the conversation with a title (final save after title generation)
            AIConversation conversationWithTitle =
                    savedConversations.stream()
                            .filter(c -> c.getTitle() != null)
                            .findFirst()
                            .orElse(null);

            assertThat(conversationWithTitle).isNotNull();
            assertThat(conversationWithTitle.getTitle()).isNotEmpty();
            assertThat(conversationWithTitle.getTitle().length()).isLessThanOrEqualTo(100);
        }
    }

    @Nested
    @DisplayName("streamQuestion Tests")
    class StreamQuestionTests {

        @Test
        @DisplayName("should stream response chunks")
        void shouldStreamResponseChunks() {
            // Given
            AIDto.ChatRequest request =
                    AIDto.ChatRequest.builder()
                            .question("Explain my budget")
                            .includeFullContext(true)
                            .build();

            when(contextBuilder.lookup(eq(userId), any(Locale.class), any(), eq(true)))
                    .thenReturn(new ConversationLedger("context", List.of()));
            when(aiProvider.chat(any())).thenReturn(Mono.just("Your budget is balanced."));
            when(conversationWriter.save(any(AIConversation.class)))
                    .thenAnswer(invocation -> invocation.getArgument(0));

            // When
            Flux<String> responseFlux = aiService.streamQuestion(userId, request);

            // Then
            StepVerifier.create(responseFlux)
                    .expectNext("Your budget is balanced.")
                    .verifyComplete();

            verify(contextBuilder).lookup(eq(userId), any(Locale.class), any(), eq(true));
            verify(aiProvider).chat(any());
        }

        @Test
        @DisplayName("should save complete response after streaming")
        void shouldSaveCompleteResponseAfterStreaming() {
            // Given
            AIDto.ChatRequest request =
                    AIDto.ChatRequest.builder().question("Test").includeFullContext(false).build();

            when(contextBuilder.lookup(eq(userId), any(Locale.class), any(), eq(false)))
                    .thenReturn(new ConversationLedger("context", List.of()));
            when(aiProvider.chat(any())).thenReturn(Mono.just("First part, second part"));

            ArgumentCaptor<AIConversation> conversationCaptor =
                    ArgumentCaptor.forClass(AIConversation.class);
            when(conversationWriter.save(conversationCaptor.capture()))
                    .thenAnswer(invocation -> invocation.getArgument(0));

            // When
            StepVerifier.create(aiService.streamQuestion(userId, request))
                    .expectNext("First part, second part")
                    .verifyComplete();

            // Then
            // Verify that conversation was saved with complete response
            verify(conversationWriter, atLeastOnce()).save(any(AIConversation.class));
        }
    }

    @Nested
    @DisplayName("listConversations Tests")
    class ListConversationsTests {

        @Test
        @DisplayName("should list all user conversations")
        void shouldListAllUserConversations() {
            // Given
            List<AIConversation> conversations =
                    Arrays.asList(
                            createConversation(1L, userId, "Net Worth Discussion"),
                            createConversation(2L, userId, "Budget Planning"),
                            createConversation(3L, userId, "Investment Advice"));

            when(conversationRepository.findByUser_IdOrderByCreatedAtDesc(userId))
                    .thenReturn(conversations);

            // When
            List<AIDto.ConversationSummary> result = aiService.listConversations(userId);

            // Then
            assertThat(result).hasSize(3);
            assertThat(result.get(0).getTitle()).isEqualTo("Net Worth Discussion");
            assertThat(result.get(1).getTitle()).isEqualTo("Budget Planning");
            assertThat(result.get(2).getTitle()).isEqualTo("Investment Advice");

            verify(conversationRepository).findByUser_IdOrderByCreatedAtDesc(userId);
        }

        @Test
        @DisplayName("should return empty list when no conversations")
        void shouldReturnEmptyListWhenNoConversations() {
            // Given
            when(conversationRepository.findByUser_IdOrderByCreatedAtDesc(userId))
                    .thenReturn(List.of());

            // When
            List<AIDto.ConversationSummary> result = aiService.listConversations(userId);

            // Then
            assertThat(result).isEmpty();
            verify(conversationRepository).findByUser_IdOrderByCreatedAtDesc(userId);
        }
    }

    @Nested
    @DisplayName("getConversation Tests")
    class GetConversationTests {

        @Test
        @DisplayName("should get conversation with messages")
        void shouldGetConversationWithMessages() {
            // Given
            Long conversationId = 1L;
            AIConversation conversation =
                    createConversation(conversationId, userId, "My Conversation");
            conversation.setMessages(
                    "[{\"role\":\"user\",\"content\":\"Hello\"},{\"role\":\"assistant\",\"content\":\"Hi!\"}]");

            when(conversationRepository.findByIdAndUser_Id(conversationId, userId))
                    .thenReturn(Optional.of(conversation));

            // When
            AIDto.ConversationDetail result = aiService.getConversation(userId, conversationId);

            // Then
            assertThat(result).isNotNull();
            assertThat(result.getId()).isEqualTo(conversationId);
            assertThat(result.getTitle()).isEqualTo("My Conversation");

            verify(conversationRepository).findByIdAndUser_Id(conversationId, userId);
        }

        @Test
        @DisplayName("should throw exception when conversation not found")
        void shouldThrowExceptionWhenConversationNotFound() {
            // Given
            Long conversationId = 999L;
            when(conversationRepository.findByIdAndUser_Id(conversationId, userId))
                    .thenReturn(Optional.empty());

            // When / Then
            assertThatThrownBy(() -> aiService.getConversation(userId, conversationId))
                    .isInstanceOf(ResourceNotFoundException.class)
                    .hasMessageContaining("Conversation not found");

            verify(conversationRepository).findByIdAndUser_Id(conversationId, userId);
        }

        @Test
        @DisplayName("should not allow access to other user's conversation")
        void shouldNotAllowAccessToOtherUsersConversation() {
            // Given
            Long conversationId = 1L;
            Long otherUserId = 999L;

            when(conversationRepository.findByIdAndUser_Id(conversationId, otherUserId))
                    .thenReturn(Optional.empty());

            // When / Then
            assertThatThrownBy(() -> aiService.getConversation(otherUserId, conversationId))
                    .isInstanceOf(ResourceNotFoundException.class);
        }
    }

    @Nested
    @DisplayName("deleteConversation Tests")
    class DeleteConversationTests {

        @Test
        @DisplayName("should delete conversation")
        void shouldDeleteConversation() {
            // Given
            Long conversationId = 1L;
            AIConversation conversation = createConversation(conversationId, userId, "To Delete");

            when(conversationRepository.findByIdAndUser_Id(conversationId, userId))
                    .thenReturn(Optional.of(conversation));

            // When
            aiService.deleteConversation(userId, conversationId);

            // Then
            verify(conversationRepository).findByIdAndUser_Id(conversationId, userId);
            verify(conversationRepository).delete(conversation);
        }

        @Test
        @DisplayName("should throw exception when deleting non-existent conversation")
        void shouldThrowExceptionWhenDeletingNonExistentConversation() {
            // Given
            Long conversationId = 999L;
            when(conversationRepository.findByIdAndUser_Id(conversationId, userId))
                    .thenReturn(Optional.empty());

            // When / Then
            assertThatThrownBy(() -> aiService.deleteConversation(userId, conversationId))
                    .isInstanceOf(ResourceNotFoundException.class)
                    .hasMessageContaining("Conversation not found");

            verify(conversationRepository).findByIdAndUser_Id(conversationId, userId);
            verify(conversationRepository, never()).delete(any());
        }

        @Test
        @DisplayName("should not allow deleting other user's conversation")
        void shouldNotAllowDeletingOtherUsersConversation() {
            // Given
            Long conversationId = 1L;
            Long otherUserId = 999L;

            when(conversationRepository.findByIdAndUser_Id(conversationId, otherUserId))
                    .thenReturn(Optional.empty());

            // When / Then
            assertThatThrownBy(() -> aiService.deleteConversation(otherUserId, conversationId))
                    .isInstanceOf(ResourceNotFoundException.class);

            verify(conversationRepository, never()).delete(any());
        }
    }

    @Nested
    @DisplayName("isAIProviderAvailable Tests")
    class IsOllamaAvailableTests {

        @Test
        @DisplayName("should return true when Ollama is available")
        void shouldReturnTrueWhenOllamaIsAvailable() {
            // Given
            when(aiProvider.isAvailable()).thenReturn(Mono.just(true));

            // When
            boolean result = aiService.isAIProviderAvailable();

            // Then
            assertThat(result).isTrue();
            verify(aiProvider).isAvailable();
        }

        @Test
        @DisplayName("should return false when Ollama is unavailable")
        void shouldReturnFalseWhenOllamaIsUnavailable() {
            // Given
            when(aiProvider.isAvailable()).thenReturn(Mono.just(false));

            // When
            boolean result = aiService.isAIProviderAvailable();

            // Then
            assertThat(result).isFalse();
            verify(aiProvider).isAvailable();
        }
    }

    // Helper methods

    private AIConversation createConversation(Long id, Long userId, String title) {
        User user = User.builder().id(userId).build();

        return AIConversation.builder()
                .id(id)
                .user(user)
                .title(title)
                .messages("[]")
                .createdAt(LocalDateTime.now())
                .updatedAt(LocalDateTime.now())
                .build();
    }

    @Nested
    @DisplayName("Locale Resolution Tests (i18n)")
    class LocaleResolutionTests {

        @ParameterizedTest
        @ValueSource(strings = {"en", "fr"})
        void usesTheUsersLocaleForTheModelInstructionsAndLedger(String language) {
            Locale locale = Locale.forLanguageTag(language);
            UserSettings settings = new UserSettings();
            settings.setLanguage(language);
            when(userSettingsRepository.findByUserId(userId)).thenReturn(Optional.of(settings));
            when(messageSource.getMessage("ai.chat.instructions", null, locale))
                    .thenReturn("Instructions " + language);
            when(contextBuilder.lookup(eq(userId), eq(locale), any(), eq(false)))
                    .thenReturn(new ConversationLedger("Ledger " + language, List.of()));
            when(aiProvider.chat(any())).thenReturn(Mono.just("Model reply " + language));
            var response =
                    aiService.askQuestion(
                            userId,
                            AIDto.ChatRequest.builder()
                                    .question("My finances?")
                                    .includeFullContext(false)
                                    .build());
            assertThat(response.getResponse()).isEqualTo("Model reply " + language);
            verify(aiProvider)
                    .chat(
                            argThat(
                                    input ->
                                            input.instructions()
                                                            .contains("Instructions " + language)
                                                    && input.instructions()
                                                            .contains("Ledger " + language)));
        }
    }
}
