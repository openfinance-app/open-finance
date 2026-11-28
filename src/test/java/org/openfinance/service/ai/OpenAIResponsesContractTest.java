package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import reactor.test.StepVerifier;

class OpenAIResponsesContractTest {
    private HttpServer server;
    private OpenAIProvider provider;
    private final AtomicReference<JsonNode> request = new AtomicReference<>();
    private final List<JsonNode> requests = new CopyOnWriteArrayList<>();
    private String rejectedParameter;
    private String contentType = "application/json";
    private String response;

    @BeforeEach
    void start() throws Exception {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.createContext(
                "/v1/responses",
                exchange -> {
                    request.set(new ObjectMapper().readTree(exchange.getRequestBody()));
                    requests.add(request.get());
                    boolean reject =
                            rejectedParameter != null && request.get().has(rejectedParameter);
                    String payload =
                            reject
                                    ? "{\"error\":{\"type\":\"invalid_request_error\",\"param\":\""
                                            + rejectedParameter
                                            + "\"}}"
                                    : response;
                    byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
                    exchange.getResponseHeaders().set("Content-Type", contentType);
                    exchange.sendResponseHeaders(reject ? 400 : 200, bytes.length);
                    exchange.getResponseBody().write(bytes);
                    exchange.close();
                });
        server.start();
        provider =
                new OpenAIProvider(
                        "audit-dummy",
                        "gpt-4o-mini",
                        0.7,
                        2048,
                        5,
                        "http://127.0.0.1:" + server.getAddress().getPort() + "/v1/responses");
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    @Test
    void sendsPrivatePromptsWithoutHostedTools() {
        response =
                "{\"status\":\"completed\",\"output\":[{\"type\":\"web_search_call\"},{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"Answer\"}]}]}";
        assertThat(
                        provider.sendPrompt("Quoted \"prompt\"\nNext line", "Context")
                                .block(Duration.ofSeconds(10)))
                .isEqualTo("Answer");
        assertThat(request.get().path("input").asText()).isEqualTo("Quoted \"prompt\"\nNext line");
        assertThat(request.get().has("tools")).isFalse();
        assertThat(request.get().path("max_output_tokens").asInt()).isEqualTo(2048);
        assertThat(request.get().has("messages")).isFalse();
        assertThat(request.get().path("store").asBoolean()).isFalse();
    }

    @Test
    void retriesWithoutRejectedTemperatureAndRemembersForSubsequentRequests() {
        rejectedParameter = "temperature";
        response =
                "{\"status\":\"completed\",\"output\":[{\"type\":\"message\",\"content\":[{\"type\":\"output_text\",\"text\":\"OK\"}]}]}";
        assertThat(
                        provider.chat(
                                        new ChatInput(
                                                "test",
                                                List.of(new ChatInput.Turn("user", "hello"))))
                                .block())
                .isEqualTo("OK");
        assertThat(provider.sendPrompt("hello again", "").block()).isEqualTo("OK");
        assertThat(requests)
                .extracting(body -> body.has("temperature"))
                .containsExactly(true, false, false);
        com.fasterxml.jackson.databind.node.ObjectNode expected = requests.getFirst().deepCopy();
        expected.remove("temperature");
        assertThat(requests.get(1)).isEqualTo(expected);
    }

    @Test
    void unrelatedBadRequestIsReturnedWithoutRetry() {
        rejectedParameter = "input";
        StepVerifier.create(provider.sendPrompt("hello", ""))
                .expectError(AIProviderException.class)
                .verify();
        assertThat(requests).hasSize(1);
    }

    @Test
    void parsesTypedResponseEventsWithoutRepeatingCompletedText() {
        contentType = "text/event-stream";
        response =
                "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\"Hello\"}\n\n"
                        + "event: response.output_text.delta\ndata: {\"type\":\"response.output_text.delta\",\"delta\":\" world\"}\n\n"
                        + "event: response.completed\ndata: {\"type\":\"response.completed\"}\n\n";
        StepVerifier.create(provider.streamResponse("Prompt", "Context"))
                .expectNext("Hello", " world")
                .verifyComplete();
        assertThat(request.get().path("stream").asBoolean()).isTrue();
        assertThat(request.get().has("tools")).isFalse();
    }

    @Test
    void propagatesAnExplicitProviderFailure() {
        response = "{\"status\":\"failed\",\"error\":{\"message\":\"Unavailable\"}}";
        StepVerifier.create(provider.sendPrompt("Prompt", "Context"))
                .expectError(AIProviderException.class)
                .verify();
    }
}
