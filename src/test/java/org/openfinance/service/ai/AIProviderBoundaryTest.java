package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import reactor.test.StepVerifier;

class AIProviderBoundaryTest {
    private HttpServer server;
    private final java.util.concurrent.atomic.AtomicInteger requests =
            new java.util.concurrent.atomic.AtomicInteger();
    private String response = "{}";
    private String contentType = "application/json";
    private int status = 200;
    private CountDownLatch release = new CountDownLatch(0);
    private CountDownLatch received = new CountDownLatch(1);

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/",
                exchange -> {
                    requests.incrementAndGet();
                    received.countDown();
                    try {
                        release.await(5, TimeUnit.SECONDS);
                    } catch (InterruptedException ex) {
                        Thread.currentThread().interrupt();
                    }
                    byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", contentType);
                    exchange.sendResponseHeaders(status, bytes.length);
                    try {
                        exchange.getResponseBody().write(bytes);
                    } finally {
                        exchange.close();
                    }
                });
        server.start();
    }

    @AfterEach
    void stop() {
        release.countDown();
        server.stop(0);
    }

    private String url() {
        return "http://127.0.0.1:" + server.getAddress().getPort();
    }

    private AtomicReference<JsonNode> capture(String path, String reply) {
        AtomicReference<JsonNode> sent = new AtomicReference<>();
        server.createContext(
                path,
                exchange -> {
                    if ("POST".equals(exchange.getRequestMethod()))
                        sent.set(new ObjectMapper().readTree(exchange.getRequestBody()));
                    byte[] data = reply.getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, data.length);
                    exchange.getResponseBody().write(data);
                    exchange.close();
                });
        return sent;
    }

    private static final String CHAT_REPLY =
            "{\"choices\":[{\"finish_reason\":\"stop\",\"message\":{\"content\":\"OK\"}}]}";
    private static final String OLLAMA_REPLY = "{\"done\":true,\"message\":{\"content\":\"OK\"}}";

    private ChatInput question(String text) {
        return new ChatInput("Use the ledger.", List.of(new ChatInput.Turn("user", text)));
    }

    private OpenAIProvider openai() {
        return new OpenAIProvider("fixture", "gpt-4o-mini", 0.2, 128, 5, url() + "/responses");
    }

    private OllamaAIProvider ollama() {
        return new OllamaAIProvider(url(), "fixture", 0.2, 128, 10, null);
    }

    @Test
    void validatesModelReadinessInsteadOfConfigurationOrAnyHttpSuccess() {
        response = "{\"id\":\"gpt-4o-mini\"}";
        assertThat(openai().isAvailable().block()).isTrue();
        status = 401;
        assertThat(openai().isAvailable().block()).isFalse();
        status = 200;
        response = "{\"models\":[]}";
        assertThat(ollama().isAvailable().block()).isFalse();
        response = "{\"models\":[{\"name\":\"fixture:latest\"}]}";
        assertThat(ollama().isAvailable().block()).isTrue();
    }

    @Test
    void usesOnlyTheSelectedOpenAiModelAndCachesItsAdvertisedWindow() {
        response =
                """
            {"data":[{"id":"other","context_window":4096},
                     {"id":"deepseek-flash","context_window":1048576,"max_output_tokens":393216}]}
            """;
        OpenAIProvider provider =
                new OpenAIProvider("", "deepseek-flash", 0.2, 2048, 5, url(), 8192);
        AIContextBudget budget = new AIContextBudget(provider, new ObjectMapper());
        assertThat(budget.inputBudget()).isEqualTo(1048576 - 2048);
        String rows = ("Recorded amount: 123.45 EUR\n").repeat(5000) + "Final mortgage record";
        assertThat(
                        budget.conversation(
                                        "Review", "Use the ledger.", rows, java.util.List.of(), 0)
                                .instructions())
                .contains("Final mortgage record")
                .doesNotContain("omitted");
        AtomicReference<JsonNode> sent = capture("/chat/completions", CHAT_REPLY);
        assertThat(provider.chat(question("Hi")).block()).isEqualTo("OK");
        assertThat(sent.get().get("max_tokens").intValue()).isEqualTo(393216);
        assertThat(provider.chat(question("x".repeat(720000))).block()).isEqualTo("OK");
        assertThat(sent.get().get("max_tokens").intValue()).isBetween(327000, 328576);
        assertThat(requests.get()).isOne();
    }

    @Test
    void checksModelDetailsWhenTheListOmitsTheWindowAndHonorsASmallerServerLimit() {
        response = "{\"data\":[{\"id\":\"fixture\",\"max_output_tokens\":4096}]}";
        server.createContext(
                "/models/fixture",
                exchange -> {
                    byte[] data =
                            "{\"id\":\"fixture\",\"max_model_len\":4096}"
                                    .getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, data.length);
                    exchange.getResponseBody().write(data);
                    exchange.close();
                });
        assertThat(
                        new OpenAIProvider("", "fixture", 0.2, 256, 5, url(), 1000000)
                                .inputTokenBudget())
                .isEqualTo(2048);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"data\":[{\"id\":\"other\",\"context_length\":65536}]}",
                "{\"data\":[{\"id\":\"fixture\",\"context_window\":-1}]}",
                "{\"data\":[{\"id\":\"fixture\",\"context_window\":1000000000000}]}",
                "invalid JSON"
            })
    void fallsBackAndCachesMissingOrInvalidMetadata(String metadata) {
        response = metadata;
        OpenAIProvider provider = new OpenAIProvider("", "fixture", 0, 128, 5, url(), 32000);
        assertThat(provider.inputTokenBudget()).isEqualTo(31872);
        assertThat(provider.inputTokenBudget()).isEqualTo(31872);
        assertThat(requests.get()).isEqualTo(2);
    }

    @Test
    void ollamaUsesTheLoadedWindowForBudgetAndGeneration() throws Exception {
        response =
                "{\"models\":[{\"name\":\"other\",\"context_length\":32768},{\"name\":\"fixture:latest\",\"context_length\":4096}]}";
        OllamaAIProvider provider =
                new OllamaAIProvider(url(), "fixture", 0.2, 5000, 5, null, 1000000);
        assertThat(provider.inputTokenBudget()).isEqualTo(2048);
        java.util.concurrent.atomic.AtomicReference<com.fasterxml.jackson.databind.JsonNode> sent =
                new java.util.concurrent.atomic.AtomicReference<>();
        server.createContext(
                "/api/chat",
                exchange -> {
                    sent.set(new ObjectMapper().readTree(exchange.getRequestBody()));
                    byte[] data =
                            "{\"done\":true,\"message\":{\"content\":\"Hello\"}}"
                                    .getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, data.length);
                    exchange.getResponseBody().write(data);
                    exchange.close();
                });
        assertThat(
                        provider.chat(
                                        new ChatInput(
                                                "system",
                                                java.util.List.of(
                                                        new ChatInput.Turn("user", "Hi"))))
                                .block())
                .isEqualTo("Hello");
        assertThat(sent.get().at("/options/num_ctx").asInt()).isEqualTo(4096);
        assertThat(sent.get().at("/options/num_predict").asInt()).isBetween(3500, 4095);
        assertThat(requests.get()).isEqualTo(2);
    }

    @ParameterizedTest
    @CsvSource({"num_ctx 16384,16384", "temperature 0.2,131072", "num_ctx 999999,131072"})
    void ollamaReadsTheConfiguredModelsParametersAndArchitectureWhenUnloaded(
            String parameters, int expected) {
        response =
                "{\"models\":[],\"parameters\":\""
                        + parameters
                        + "\",\"model_info\":{\"general.architecture\":\"llama\",\"llama.context_length\":131072}}";
        assertThat(ollama().inputTokenBudget()).isEqualTo(expected - 128);
        assertThat(requests.get()).isEqualTo(2);
    }

    @Test
    void combinesTheResponsesModelWindowWithTheServedOutputLimitFromTheList() {
        response = "{\"id\":\"fixture\",\"context_window\":80000}";
        capture(
                "/models",
                "{\"data\":[{\"id\":\"fixture\",\"max_output_tokens\":20000,\"top_provider\":{\"max_completion_tokens\":12000}}]}");
        // The detail route is more specific than the list route.
        capture("/models/fixture", response);
        AtomicReference<JsonNode> sent =
                capture(
                        "/responses",
                        "{\"status\":\"completed\",\"output\":[{\"content\":[{\"type\":\"output_text\",\"text\":\"OK\"}]}]}");
        OpenAIProvider provider =
                new OpenAIProvider("", "fixture", 0, 512, 5, url() + "/responses", 8192);
        assertThat(provider.inputTokenBudget()).isEqualTo(80000 - 2048);
        assertThat(provider.chat(question("Hi")).block()).isEqualTo("OK");
        assertThat(sent.get().get("max_output_tokens").intValue()).isEqualTo(12000);
    }

    @ParameterizedTest
    @CsvSource({"0,0", "7000,7000"})
    void usesConfiguredFallbackOrLeavesReplyLengthToTheEndpoint(int fallback, int expected) {
        response =
                "{\"data\":[{\"id\":\"fixture\",\"context_length\":32000,\"max_output_tokens\":-5}]}";
        AtomicReference<JsonNode> sent = capture("/chat/completions", CHAT_REPLY);
        OpenAIProvider provider = new OpenAIProvider("", "fixture", 0, fallback, 5, url(), 8192);
        assertThat(provider.chat(question("Hi")).block()).isEqualTo("OK");
        if (expected == 0) assertThat(sent.get().has("max_tokens")).isFalse();
        else assertThat(sent.get().get("max_tokens").intValue()).isEqualTo(expected);
        assertThat(provider.inputTokenBudget()).isEqualTo(32000 - 2048);
    }

    @ParameterizedTest
    @CsvSource({
        "num_predict 7000,512,7000",
        "num_predict -1,512,0",
        "temperature 0.3,512,512",
        "temperature 0.3,0,0"
    })
    void appliesOllamaModelOutputSettingsWithTheLoadedWindow(
            String parameters, int fallback, int expected) {
        response = "{\"models\":[{\"name\":\"fixture:latest\",\"context_length\":16384}]}";
        capture(
                "/api/show",
                "{\"parameters\":\""
                        + parameters
                        + "\",\"model_info\":{\"general.architecture\":\"llama\",\"llama.context_length\":65536}}");
        AtomicReference<JsonNode> sent = capture("/api/chat", OLLAMA_REPLY);
        OllamaAIProvider provider = new OllamaAIProvider(url(), "fixture", 0.2, fallback, 5, null);
        assertThat(provider.chat(question("Hi")).block()).isEqualTo("OK");
        assertThat(sent.get().at("/options/num_ctx").intValue()).isEqualTo(16384);
        if (expected == 0) assertThat(sent.get().at("/options").has("num_predict")).isFalse();
        else assertThat(sent.get().at("/options/num_predict").intValue()).isEqualTo(expected);
    }

    @Test
    void ollamaPromptAndStreamDelegateGenerationWhenTheModelRequestsUnlimitedPrediction() {
        response = "{\"models\":[{\"name\":\"fixture:latest\",\"context_length\":16384}]}";
        capture("/api/show", "{\"parameters\":\"num_predict -1\"}");
        AtomicReference<JsonNode> sent =
                capture(
                        "/api/chat",
                        "{\"model\":\"fixture\",\"message\":{\"role\":\"assistant\",\"content\":\"OK\"},\"done\":true}");
        OllamaAIProvider provider = new OllamaAIProvider(url(), "fixture", 0.2, 512, 5, null);
        assertThat(provider.sendPrompt("Hi", "").block()).isEqualTo("OK");
        assertThat(sent.get().at("/options").has("num_predict")).isFalse();
        provider.streamResponse("Hi", "").collectList().block(Duration.ofSeconds(5));
        assertThat(sent.get().get("stream").booleanValue()).isTrue();
        assertThat(sent.get().at("/options").has("num_predict")).isFalse();
    }

    @Test
    void rejectsIncompleteSynchronousAndStreamingResponses() {
        response =
                "{\"status\":\"incomplete\",\"incomplete_details\":{\"reason\":\"max_output_tokens\"},\"output\":[{\"content\":[{\"type\":\"output_text\",\"text\":\"Unfinished\"}]}]}";
        StepVerifier.create(openai().sendPrompt("Question", "Context"))
                .expectError(AIProviderException.class)
                .verify();
        contentType = "text/event-stream";
        response =
                "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Unfinished\"}\n\ndata: {\"type\":\"response.incomplete\"}\n\n";
        StepVerifier.create(openai().streamResponse("Question", "Context"))
                .expectNext("Unfinished")
                .expectError(AIProviderException.class)
                .verify();
        response = "data: {\"type\":\"response.output_text.delta\",\"delta\":\"Abrupt end\"}\n\n";
        StepVerifier.create(openai().streamResponse("Question", "Context"))
                .expectNext("Abrupt end")
                .expectError(AIProviderException.class)
                .verify();
    }

    @Test
    void ollamaHonoursTheCallersDeadlineWhileHttpIsStillPending() throws Exception {
        release = new CountDownLatch(1);
        response =
                "{\"model\":\"fixture\",\"message\":{\"role\":\"assistant\",\"content\":\"Done\"},\"done\":true}";
        long start = System.nanoTime();
        assertThatThrownBy(
                        () ->
                                ollama().sendPrompt("Question", "Context")
                                        .block(Duration.ofSeconds(1)))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Timeout");
        assertThat(received.await(1, TimeUnit.SECONDS)).isTrue();
        assertThat(Duration.ofNanos(System.nanoTime() - start)).isLessThan(Duration.ofSeconds(3));
        release.countDown();
    }

    @ParameterizedTest
    @CsvSource(
            value = {"fixture|NULL", "fixture|''", "fixture|'  '"},
            delimiter = '|',
            nullValues = "NULL")
    void incompleteConfigurationIsUnavailableWithoutAnHttpRequest(String key, String model) {
        OpenAIProvider provider = new OpenAIProvider(key, model, 0.2, 128, 1, url());
        assertThat(provider.isAvailable().block()).isFalse();
        assertThat(received.getCount()).isEqualTo(1);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"status\":\"completed\",\"output\":[]}",
                "{\"status\":\"completed\",\"output\":[{\"content\":[{\"type\":\"refusal\",\"refusal\":\"Cannot answer\"}]}]}",
                "{\"status\":\"completed\",\"output\":[{\"content\":[{\"type\":\"reasoning\",\"text\":\"Hidden reasoning\"}]}]}"
            })
    void refusalsAndNonAnswerContentCannotMasqueradeAsSuccessfulAnswers(String body) {
        response = body;
        StepVerifier.create(openai().sendPrompt("Question", "Context"))
                .expectError(AIProviderException.class)
                .verify();
    }

    @ParameterizedTest
    @CsvSource(
            value = {
                "url_citation|https://example.test/a|true",
                        "url_citation|http://example.test/a|true",
                "url_citation|javascript:alert(1)|false", "url_citation|file:///tmp/report|false",
                "url_citation|/relative|false", "file_citation|https://example.test/a|false"
            },
            delimiter = '|')
    void onlyHttpCitationsAreEmittedAndBracketedTitlesCannotBreakTheirLabel(
            String kind, String link, boolean accepted) throws Exception {
        ObjectMapper json = new ObjectMapper();
        com.fasterxml.jackson.databind.node.ObjectNode root =
                json.createObjectNode().put("status", "completed");
        com.fasterxml.jackson.databind.node.ObjectNode part =
                root.putArray("output")
                        .addObject()
                        .putArray("content")
                        .addObject()
                        .put("type", "output_text")
                        .put("text", "Answer");
        part.putArray("annotations")
                .addObject()
                .put("type", kind)
                .put("url", link)
                .put("title", "[Reference]");
        response = json.writeValueAsString(root);
        assertThat(openai().sendPrompt("Question", "Context").block())
                .isEqualTo(accepted ? "Answer\n[Reference](<" + link + ">)" : "Answer");
    }

    @ParameterizedTest
    @ValueSource(strings = {"response.failed", "response.refusal.delta", "error"})
    void terminalStreamingErrorsCannotCompleteSuccessfully(String event) {
        contentType = "text/event-stream";
        response = "data: {\"type\":\"" + event + "\"}\n\n";
        StepVerifier.create(openai().streamResponse("Question", "Context"))
                .expectError(AIProviderException.class)
                .verify();
    }

    @Test
    void unknownModelsStillReceiveAConservativePositiveTokenBudget() {
        OpenAIProvider provider =
                new OpenAIProvider("fixture", "unregistered-local-model", 0.2, 128, 1, url());
        assertThat(provider.chatTextTokens("A lengthy question about recorded spending"))
                .isGreaterThan(10);
    }

    @ParameterizedTest
    @CsvSource(
            value = {
                "fixture|fixture|true",
                "fixture|fixture:latest|true",
                "fixture:small|fixture:small|true",
                "fixture:small|fixture:latest|false",
                "fixture|different|false"
            },
            delimiter = '|')
    void ollamaReadinessRequiresTheRequestedModelAndTag(
            String configured, String advertised, boolean ready) {
        response = "{\"models\":[{\"model\":\"" + advertised + "\"}]}";
        assertThat(new OllamaAIProvider(url(), configured, 0.2, 128, 2, "  ").isAvailable().block())
                .isEqualTo(ready);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "{\"done\":false,\"message\":{\"content\":\"partial\"}}",
                "{\"done\":true,\"message\":{\"content\":\" \"}}",
                "{\"done\":true}"
            })
    void ollamaRejectsIncompleteAndEmptyStructuredAnswers(String body) throws Exception {
        response = body;
        StepVerifier.create(
                        ollama().sendStructuredPrompt(
                                        "Question",
                                        "Context",
                                        new ObjectMapper().readTree("{\"type\":\"object\"}")))
                .expectError(AIProviderException.class)
                .verify();
    }
}
