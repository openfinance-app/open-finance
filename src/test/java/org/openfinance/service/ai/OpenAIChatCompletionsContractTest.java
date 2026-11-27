package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import reactor.test.StepVerifier;

class OpenAIChatCompletionsContractTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String MODEL = "org/local-model";
    private final AtomicReference<JsonNode> request = new AtomicReference<>();
    private final AtomicReference<String> authorization = new AtomicReference<>();
    private HttpServer server;
    private String response;
    private String contentType = "application/json";
    private boolean rejectStructuredFormat;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/gateway/v1/chat/completions",
                exchange -> {
                    request.set(JSON.readTree(exchange.getRequestBody()));
                    authorization.set(exchange.getRequestHeaders().getFirst("Authorization"));
                    boolean unsupported =
                            rejectStructuredFormat && request.get().has("response_format");
                    byte[] bytes =
                            (unsupported ? "{\"error\":\"Unsupported response_format\"}" : response)
                                    .getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", contentType);
                    exchange.sendResponseHeaders(unsupported ? 400 : 200, bytes.length);
                    exchange.getResponseBody().write(bytes);
                    exchange.close();
                });
        server.start();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private OpenAIProvider provider(String suffix, String key) {
        return new OpenAIProvider(
                key,
                MODEL,
                0.7,
                256,
                5,
                "http://127.0.0.1:" + server.getAddress().getPort() + "/gateway/v1" + suffix);
    }

    @ParameterizedTest
    @ValueSource(strings = {"", "/", "/chat/completions/"})
    void acceptsApiBaseOrEndpointAndPassesTheModelAndKey(String suffix) {
        response =
                """
                {"choices":[{"finish_reason":"stop","message":{"content":"Hello"}}]}
                """;
        assertThat(provider(suffix, "fixture-key").sendPrompt("Question", "Context").block())
                .isEqualTo("Hello");
        assertThat(authorization.get()).isEqualTo("Bearer fixture-key");
        assertThat(request.get().path("model").asText()).isEqualTo(MODEL);
        assertThat(request.get().at("/messages/0/content").asText()).contains("Context");
        assertThat(request.get().at("/messages/1/content").asText()).isEqualTo("Question");
        assertThat(request.get().has("tools")).isFalse();
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void structuredChatWorksWithOrWithoutNativeSchemaSupport(boolean rejectsSchema) {
        rejectStructuredFormat = rejectsSchema;
        response =
                """
                {"choices":[{"finish_reason":"stop","message":{"content":"{}"}}]}
                """;
        JsonNode schema = LedgerQuery.schema(JSON);
        assertThat(
                        provider("/", "")
                                .sendStructuredPrompt("Classify", "Task context", schema)
                                .block())
                .isEqualTo("{}");
        assertThat(authorization.get()).isNull();
        assertThat(request.get().at("/messages/0/content").asText()).contains("Task context");
        if (rejectsSchema) {
            assertThat(request.get().at("/messages/0/content").asText())
                    .contains(schema.toString());
            assertThat(request.get().has("response_format")).isFalse();
        } else {
            assertThat(request.get().at("/response_format/json_schema/schema")).isEqualTo(schema);
            assertThat(request.get().at("/response_format/json_schema/strict").asBoolean())
                    .isTrue();
        }
    }

    @Test
    void streamsDeltasAndRecognizesTheDoneMarker() {
        contentType = "text/event-stream";
        response =
                """
                data: {"choices":[{"delta":{"role":"assistant"}}]}

                data: {"choices":[{"delta":{"content":"Hello "}}]}

                data: {"choices":[{"delta":{"content":"world"},"finish_reason":"stop"}]}

                data: [DONE]

                """;
        StepVerifier.create(provider("/", null).streamResponse("Question", "Context"))
                .expectNext("Hello ", "world")
                .verifyComplete();
        assertThat(request.get().path("stream").asBoolean()).isTrue();
    }

    @Test
    void rejectsTruncatedAnswersInBothFormats() {
        OpenAIProvider provider = provider("/", "");
        response =
                """
                {"choices":[{"finish_reason":"length","message":{"content":"partial"}}]}
                """;
        StepVerifier.create(provider.sendPrompt("Question", ""))
                .expectError(AIProviderException.class)
                .verify();
        contentType = "text/event-stream";
        response = "data: {\"choices\":[{\"delta\":{\"content\":\"partial\"}}]}\n\n";
        StepVerifier.create(provider.streamResponse("Question", ""))
                .expectNext("partial")
                .expectError(AIProviderException.class)
                .verify();
    }

    @Test
    void checksTheConfiguredModelInTheCatalog() {
        AtomicReference<String> advertised = new AtomicReference<>("different-model");
        server.createContext(
                "/gateway/v1/models",
                exchange -> {
                    byte[] bytes =
                            ("{\"data\":[{\"id\":\"" + advertised.get() + "\"}]}")
                                    .getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", "application/json");
                    exchange.sendResponseHeaders(200, bytes.length);
                    exchange.getResponseBody().write(bytes);
                    exchange.close();
                });
        OpenAIProvider provider = provider("/chat/completions", null);
        assertThat(provider.isAvailable().block()).isFalse();
        advertised.set(MODEL);
        assertThat(provider.isAvailable().block()).isTrue();
    }
}
