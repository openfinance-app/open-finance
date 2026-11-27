package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.openfinance.dto.AIDto;

class AIContextBudgetTest {
    @Test
    void bothRolesAndCurrentFiguresSurviveAnOversizedPriorReply() {
        AIProvider provider =
                new OpenAIProvider(
                        "fixture", "unregistered-model", 0.7, 64, 1, "http://127.0.0.1:1", 600);
        AIContextBudget budget = new AIContextBudget(provider, new ObjectMapper());
        String longReply = "Rent " + "details ".repeat(300) + "keep the savings goal.";
        List<AIDto.Message> history =
                List.of(
                        AIDto.Message.builder().role("user").content("What about rent?").build(),
                        AIDto.Message.builder().role("assistant").content(longReply).build());
        ChatInput input =
                budget.conversation(
                        "Could we adjust that?",
                        "Use this ledger.",
                        "Rent: 100 EUR\n" + "x".repeat(2000),
                        history,
                        10);
        assertThat(input.turns())
                .extracting(ChatInput.Turn::role)
                .containsExactly("user", "assistant", "user");
        assertThat(input.turns().get(1).content())
                .startsWith("Rent")
                .contains("[…]")
                .endsWith("keep the savings goal.");
        assertThat(input.turns().getLast().content()).isEqualTo("Could we adjust that?");
        assertThat(input.instructions()).contains("Rent: 100 EUR").doesNotContain("xxx");
        assertThat(history.get(1).getContent()).isEqualTo(longReply);
    }

    @Test
    void preservesACompleteBalanceWhenAWindowIsTooSmallForTheOmissionNotice() {
        AIProvider provider =
                new OpenAIProvider(
                        "fixture", "unregistered-model", 0.7, 64, 1, "http://127.0.0.1:1", 194);
        AIContextBudget budget = new AIContextBudget(provider, new ObjectMapper());
        ChatInput input =
                budget.conversation(
                        "Balance?",
                        "Use facts.",
                        "Reserve: 10 EUR\n" + "x".repeat(500),
                        List.of(),
                        1);
        assertThat(input.instructions()).contains("Reserve: 10 EUR").doesNotContain("xxx");
    }

    @Test
    void boundsActualOpenAiInputIncludingInstructionsAndOutputAllowance() {
        OpenAIProvider provider =
                new OpenAIProvider(
                        "fixture", "gpt-4o-mini", 0.2, 128, 1, "http://127.0.0.1:1", 1200);
        AIContextBudget budget = new AIContextBudget(provider, new ObjectMapper());
        List<AIDto.Message> history = new ArrayList<>();
        for (int i = 0; i < 20; i++)
            history.add(
                    AIDto.Message.builder()
                            .role(i % 2 == 0 ? "user" : "assistant")
                            .content("Turn " + i + " word".repeat(120))
                            .build());
        var schema = LedgerQuery.schema(new ObjectMapper());
        String context =
                budget.lookupInstructions(
                        "What is my cash flow?", "Select data.", schema, history, 10);
        assertThat(provider.chatTextTokens(context + schema + "What is my cash flow?") + 384)
                .isLessThanOrEqualTo(1072);
        assertThat(context).contains("Turn 19").doesNotContain("Turn 0 ");
    }

    @Test
    void neverCutsAFinancialFactInHalf() {
        AIProvider provider =
                new AIProvider() {
                    public int inputTokenBudget() {
                        return 900;
                    }

                    public reactor.core.publisher.Mono<String> sendPrompt(String p, String c) {
                        return reactor.core.publisher.Mono.empty();
                    }

                    public reactor.core.publisher.Mono<String> chat(ChatInput input) {
                        return reactor.core.publisher.Mono.empty();
                    }

                    public reactor.core.publisher.Mono<String> sendStructuredPrompt(
                            String p, String c, com.fasterxml.jackson.databind.JsonNode schema) {
                        return reactor.core.publisher.Mono.empty();
                    }

                    public reactor.core.publisher.Flux<String> streamResponse(String p, String c) {
                        return reactor.core.publisher.Flux.empty();
                    }

                    public reactor.core.publisher.Mono<Boolean> isAvailable() {
                        return reactor.core.publisher.Mono.just(false);
                    }

                    public String getProviderName() {
                        return "fixture";
                    }
                };
        AIContextBudget budget = new AIContextBudget(provider, new ObjectMapper());
        ChatInput input =
                budget.conversation(
                        "Question", "Reference.", "Small record\n" + "漢".repeat(500), List.of(), 1);
        assertThat(input.instructions()).contains("Small record", "omitted").doesNotContain("漢");
        assertThatThrownBy(
                        () ->
                                budget.lookupInstructions(
                                        "漢".repeat(500),
                                        "",
                                        LedgerQuery.schema(new ObjectMapper()),
                                        List.of(),
                                        1))
                .isInstanceOf(IllegalArgumentException.class);
    }
}
