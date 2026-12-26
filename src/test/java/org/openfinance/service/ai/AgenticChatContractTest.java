package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.dto.AIDto;
import org.openfinance.service.TransactionEditService;

class AgenticChatContractTest {
    private final ObjectMapper json = new ObjectMapper();

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"name\":\"Savings\",\"balance\":240}",
                "{\"name\":\"example\",\"function\":{\"name\":\"accounts\",\"arguments\":{}}}",
                "Here is the example you asked for.\n```json\n{\"name\":\"accounts\",\"arguments\":{}}\n```",
                "{\"name\":\"accounts\",\"arguments\":{}}\nThis example reads your accounts."
            })
    void ordinaryJsonAndExplanationsRemainValidReplies(String reply) {
        assertThat(AgentTools.requiresReplyRetry(reply)).isFalse();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"name\":\"greeting\",\"parameters\":{\"purpose\":\"Comment puis-je vous aider aujourd\\'hui?\"}}",
                "{\"name\":\"accounts\",\"parameters{\"purpose\":\"Which account has the highest balance?\",\"subject\":\"\"}}",
                "<tool_call>{'name':'greeting','parameters':{}}</tool_call>"
            })
    void recognizesMisplacedCallsWithModelGeneratedEscapes(String reply) {
        assertThat(AgentTools.requiresReplyRetry(reply)).isTrue();
    }

    @org.junit.jupiter.api.Test
    void smallContextsReturnTheRecoverableSignalAndTrimOlderHistoryFirst() {
        ChatInput conversation =
                new ChatInput(
                        "system",
                        List.of(
                                new ChatInput.Turn("user", "old ".repeat(1700)),
                                new ChatInput.Turn("assistant", "old answer"),
                                new ChatInput.Turn("user", "current question")));
        var body = json.createObjectNode();
        assertThat(
                        AgentTools.prepare(
                                AgentTools.Wire.OLLAMA,
                                body,
                                conversation,
                                List.of(),
                                6000,
                                String::length))
                .isTrue();
        assertThat(body.path("messages")).hasSize(2);
        assertThat(body.at("/messages/1/content").asText()).isEqualTo("current question");
        for (AIProvider provider :
                List.of(
                        new OllamaAIProvider("http://127.0.0.1", "test", 0, 256, 10, null),
                        new OpenAIProvider("", "test", 0, 256, 10, "http://127.0.0.1/v1"))) {
            var operation = provider.toolChat(conversation, List.of(), 1);
            org.assertj.core.api.Assertions.assertThatThrownBy(operation::block)
                    .isInstanceOf(AgentTools.ContextFull.class);
        }
    }

    @org.junit.jupiter.api.Test
    void pageAndFiltersSurviveEveryToolTransportAndDistinguishLookups() throws Exception {
        var args =
                json.createObjectNode()
                        .put("period", "all")
                        .put("subject", "market")
                        .put("accountId", 7)
                        .put("page", 1)
                        .put("size", 5);
        LedgerQuery mcp = LedgerQuery.toolCall("transactions", args, json);
        AgentTools.Call call = new AgentTools.Call("id", "transactions", args.toString());
        assertThat(AgentTools.query(call, json).query()).isEqualTo(mcp);
        var selection =
                json.createObjectNode()
                        .put("focus", "transactions")
                        .put("period", "all")
                        .put("subject", "market")
                        .put("purpose", "Review more purchases");
        var filters = selection.putArray("filters");
        for (String field : List.of("page", "size", "accountId"))
            filters.addObject().put("name", field).set("value", args.get(field));
        assertThat(AgentTools.selection(selection).query()).isEqualTo(mcp);
        assertThat(LedgerQuery.toolCall("transactions", args.put("page", 2), json))
                .isNotEqualTo(mcp);
        org.assertj.core.api.Assertions.assertThatThrownBy(
                        () -> LedgerQuery.toolCall("accounts", args, json))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @EnumSource(AgentTools.Wire.class)
    void imageTranscriptionHasNoLedgerConversationOrTools(AgentTools.Wire wire) throws Exception {
        List<JsonNode> requests = new ArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/",
                exchange -> {
                    if ("GET".equals(exchange.getRequestMethod())
                            || "/api/show".equals(exchange.getRequestURI().getPath())) {
                        exchange.sendResponseHeaders(404, -1);
                        exchange.close();
                        return;
                    }
                    requests.add(json.readTree(exchange.getRequestBody()));
                    byte[] result =
                            textReply(wire, "Sample receipt").getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, result.length);
                    exchange.getResponseBody().write(result);
                    exchange.close();
                });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort();
            AIProvider provider =
                    wire == AgentTools.Wire.OLLAMA
                            ? new OllamaAIProvider(url, "fixture", 0, 256, 10, null)
                            : new OpenAIProvider(
                                    "",
                                    "fixture",
                                    0,
                                    256,
                                    10,
                                    url
                                            + (wire == AgentTools.Wire.RESPONSES
                                                    ? "/v1/responses"
                                                    : "/v1"));
            assertThat(provider.readImage("image/png", new byte[] {1, 2, 3}).block())
                    .isEqualTo("Sample receipt");
            assertThat(requests).hasSize(1);
            JsonNode request = requests.getFirst();
            assertThat(request.toString())
                    .contains(AttachmentReader.IMAGE_INSTRUCTIONS)
                    .doesNotContain("tools", "<ledger>", "assistant", "previous_response_id");
            assertThat(request.path(wire == AgentTools.Wire.RESPONSES ? "input" : "messages"))
                    .hasSize(1);
            String data = "data:image/png;base64,AQID";
            switch (wire) {
                case OLLAMA -> assertThat(request.at("/messages/0/images/0").asText())
                        .isEqualTo("AQID");
                case CHAT_COMPLETIONS -> assertThat(
                                request.at("/messages/0/content/1/image_url/url").asText())
                        .isEqualTo(data);
                case RESPONSES -> {
                    assertThat(request.path("store").asBoolean(true)).isFalse();
                    assertThat(request.at("/input/0/content/1/image_url").asText()).isEqualTo(data);
                }
            }
        } finally {
            server.stop(0);
        }
    }

    @ParameterizedTest
    @EnumSource(AgentTools.Wire.class)
    void readsAgainAfterAResultAndReplaysTheCorrectToolIds(AgentTools.Wire wire) throws Exception {
        List<JsonNode> requests = new ArrayList<>();
        HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/",
                exchange -> {
                    if ("GET".equals(exchange.getRequestMethod())
                            || "/api/show".equals(exchange.getRequestURI().getPath())) {
                        exchange.sendResponseHeaders(404, -1);
                        exchange.close();
                        return;
                    }
                    JsonNode request = json.readTree(exchange.getRequestBody());
                    requests.add(request);
                    String response =
                            switch (requests.size()) {
                                case 1 -> call(wire, "march", "spending", "2026-03-01/2026-03-31");
                                case 2 -> call(wire, "april", "spending", "2026-04-01/2026-04-30");
                                case 4 -> textReply(
                                        wire,
                                        "{\"focus\":\"none\",\"period\":\"current\",\"subject\":\"\",\"purpose\":\"\"}");
                                default -> textReply(wire, "March 26.40 EUR, April 37.80 EUR.");
                            };
                    byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, bytes.length);
                    exchange.getResponseBody().write(bytes);
                    exchange.close();
                });
        server.start();
        try {
            String url = "http://127.0.0.1:" + server.getAddress().getPort();
            AIProvider provider =
                    wire == AgentTools.Wire.OLLAMA
                            ? new OllamaAIProvider(url, "fixture", 0, 256, 10, null)
                            : new OpenAIProvider(
                                    "",
                                    "fixture",
                                    0,
                                    256,
                                    10,
                                    url
                                            + (wire == AgentTools.Wire.RESPONSES
                                                    ? "/v1/responses"
                                                    : "/v1"));
            FinancialContextBuilder ledger = mock(FinancialContextBuilder.class);
            when(ledger.lookup(eq(41L), eq(Locale.ENGLISH), any(), eq(true)))
                    .thenAnswer(
                            inv -> {
                                LedgerQuery query = inv.getArgument(2);
                                assertThat(query.focus()).isEqualTo(LedgerQuery.Section.SPENDING);
                                return new ConversationLedger(
                                        query.start().equals(LocalDate.of(2026, 3, 1))
                                                ? "March: 26.40 EUR"
                                                : "April: 37.80 EUR",
                                        List.of());
                            });
            AIRequestLimits limits = new AIRequestLimits();
            LedgerChatAgent agent =
                    new LedgerChatAgent(
                            provider,
                            new AIContextBudget(provider, json),
                            ledger,
                            json,
                            limits,
                            mock(TransactionEditService.class),
                            mock(AttachmentReader.class));
            AIDto.Message result =
                    agent.answer(
                            41L,
                            AIDto.ChatRequest.builder()
                                    .question("Compare March and April")
                                    .includeFullContext(true)
                                    .build(),
                            Locale.ENGLISH,
                            "Use the figures.",
                            List.of(),
                            2,
                            limits.deadline());
            assertThat(result.getContent()).isEqualTo("March 26.40 EUR, April 37.80 EUR.");
            verify(ledger, times(2)).lookup(eq(41L), eq(Locale.ENGLISH), any(), eq(true));
            assertThat(result.getActivity())
                    .filteredOn(s -> "tool".equals(s.kind()))
                    .extracting(AIDto.Activity::start)
                    .containsExactly("2026-03-01", "2026-04-01");
            assertThat(result.getActivity())
                    .filteredOn(s -> "tool".equals(s.kind()))
                    .allMatch(s -> "done".equals(s.status()) && "spending".equals(s.tool()));
            assertThat(result.getActivity())
                    .filteredOn(s -> "tool".equals(s.kind()))
                    .allMatch(s -> "Check the monthly spending total.".equals(s.summary()));
            String visible = json.writeValueAsString(result);
            assertThat(visible).doesNotContain("encrypted_content", "Read the next result");
            if (wire == AgentTools.Wire.RESPONSES) {
                assertThat(visible).contains("Comparing the requested periods");
                assertThat(requests.getFirst().at("/reasoning/summary").asText()).isEqualTo("auto");
            }
            assertThat(requests).hasSize(5);
            assertThat(requests.get(3).toString()).contains("<ledger>", "26.40 EUR", "37.80 EUR");
            assertThat(requests.getLast().has("tools")).isFalse();
            assertThat(requests.getLast().toString()).contains("26.40 EUR", "37.80 EUR");
            assertThat(requests.getFirst().path("tools"))
                    .hasSize(wire == AgentTools.Wire.OLLAMA ? 14 : 13);
            assertThat(requests.getFirst().path("tools").findValuesAsText("name"))
                    .contains("edit_transaction", "read_attachments");
            String field = wire == AgentTools.Wire.RESPONSES ? "input" : "messages";
            JsonNode second = requests.get(1).path(field);
            JsonNode last = requests.get(2).path(field);
            assertThat(second.toString()).contains("26.40 EUR").doesNotContain("37.80 EUR");
            assertThat(last.toString()).contains("26.40 EUR", "37.80 EUR");
            JsonNode march = second.get(second.size() - 1);
            JsonNode april = last.get(last.size() - 1);
            switch (wire) {
                case RESPONSES -> {
                    assertThat(march.path("call_id").asText()).isEqualTo("march");
                    assertThat(april.path("call_id").asText()).isEqualTo("april");
                    assertThat(last.toString())
                            .contains("encrypted_content", "function_call_output");
                }
                case CHAT_COMPLETIONS -> {
                    assertThat(march.path("tool_call_id").asText()).isEqualTo("march");
                    assertThat(april.path("tool_call_id").asText()).isEqualTo("april");
                }
                case OLLAMA -> {
                    assertThat(march.path("tool_name").asText()).isEqualTo("spending");
                    assertThat(april.path("role").asText()).isEqualTo("tool");
                    assertThat(last.toString()).contains("thinking");
                }
            }
        } finally {
            server.stop(0);
        }
    }

    private String call(AgentTools.Wire wire, String id, String name, String period)
            throws java.io.IOException {
        String args =
                json.writeValueAsString(
                        java.util.Map.of(
                                "reporting_period",
                                period,
                                "purpose",
                                "Check the monthly spending total."));
        String quoted = json.writeValueAsString(args);
        return switch (wire) {
            case RESPONSES -> """
                {"status":"completed","output":[{"type":"reasoning","id":"r-%s","encrypted_content":"test","summary":[{"type":"summary_text","text":"Comparing the requested periods"}]},{"type":"function_call","call_id":"%s","name":"%s","arguments":%s}]}
                """
                    .formatted(id, id, name, quoted);
            case CHAT_COMPLETIONS -> """
                {"choices":[{"finish_reason":"tool_calls","message":{"role":"assistant","tool_calls":[{"type":"function","id":"%s","function":{"name":"%s","arguments":%s}}]}}]}
                """
                    .formatted(id, name, quoted);
            case OLLAMA -> """
                {"done":true,"message":{"role":"assistant","thinking":"Read the next result","tool_calls":[{"function":{"name":"%s","arguments":%s}}]}}
                """
                    .formatted(name, args);
        };
    }

    private String textReply(AgentTools.Wire wire, String answer) throws java.io.IOException {
        String body = json.writeValueAsString(answer);
        return switch (wire) {
            case RESPONSES -> "{\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"role\":\"assistant\",\"content\":[{\"type\":\"output_text\",\"text\":"
                    + body
                    + "}]}]}";
            case CHAT_COMPLETIONS -> "{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"role\":\"assistant\",\"content\":"
                    + body
                    + "}}]}";
            case OLLAMA -> "{\"done\":true,\"message\":{\"role\":\"assistant\",\"content\":"
                    + body
                    + "}}";
        };
    }
}
