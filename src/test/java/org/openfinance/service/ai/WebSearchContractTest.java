package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Locale;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.config.AIProviderConfig;
import org.openfinance.dto.AIDto;
import org.openfinance.service.TransactionEditService;
import org.springframework.boot.env.YamlPropertySourceLoader;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.core.env.SystemEnvironmentPropertySource;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.web.reactive.function.client.ClientResponse;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;
import reactor.test.StepVerifier;

class WebSearchContractTest {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final WebSearchQuery MORTGAGE =
            new WebSearchQuery("Crédit & Habitat 20-year fixed mortgage on €180000 at 4.2%");
    private static final String SOURCE = "https://statistics.example/rates";
    private static final String CHAT_RESULT =
            """
            {"choices":[{"finish_reason":"stop","message":{"content":"Published rate","annotations":[
            {"type":"url_citation","url_citation":{"url":"https://statistics.example/rates"}}]}}]}
            """;
    private static final String RESPONSE_RESULT =
            """
            {"status":"completed","output":[{"type":"web_search_call"},{"type":"message","content":[
            {"type":"output_text","text":"Published rate","annotations":[
            {"type":"url_citation","url":"https://statistics.example/rates"}]}]}]}
            """;
    private final List<JsonNode> hosted = new CopyOnWriteArrayList<>();
    private final List<URI> fallback = new CopyOnWriteArrayList<>();
    private final List<String> forwardedHeaders = new CopyOnWriteArrayList<>();
    private HttpServer server;
    private String base;
    private String card = "{}";
    private String chat = CHAT_RESULT;
    private String responses = RESPONSE_RESULT;
    private int nativeStatus = 200;
    private String hits =
            """
            {"results":[{"url":"javascript:void(0)","title":"Ignore"},
             {"url":"https://statistics.example/rates","title":"Public report","content":"Published rate"}]}
            """;

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        base = "http://127.0.0.1:" + server.getAddress().getPort();
        server.createContext(
                "/v1/models", exchange -> reply(exchange, 200, "{\"data\":[" + card + "]}"));
        server.createContext("/v1/chat/completions", exchange -> nativeReply(exchange, chat));
        server.createContext("/v1/responses", exchange -> nativeReply(exchange, responses));
        server.createContext(
                "/search",
                exchange -> {
                    fallback.add(exchange.getRequestURI());
                    for (String header : List.of("Authorization", "X-Encryption-Key", "Cookie"))
                        if (exchange.getRequestHeaders().containsKey(header))
                            forwardedHeaders.add(header);
                    reply(exchange, 200, hits);
                });
        server.start();
    }

    private void nativeReply(HttpExchange exchange, String body) throws IOException {
        hosted.add(JSON.readTree(exchange.getRequestBody()));
        reply(exchange, nativeStatus, body);
    }

    private void reply(HttpExchange exchange, int status, String body) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, bytes.length);
        exchange.getResponseBody().write(bytes);
        exchange.close();
    }

    @AfterEach
    void stop() {
        server.stop(0);
    }

    private OpenAIProvider openai(String suffix) {
        return new OpenAIProvider(
                "private-provider-key",
                "fixture",
                0,
                128,
                5,
                base + "/v1" + suffix,
                8192,
                base,
                15);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {"responses", "chat-options", "announced-tool", "responses-on-chat-gateway"})
    void prefersCitedHostedResults(String mode) {
        if (mode.equals("announced-tool"))
            card = "{\"id\":\"fixture\",\"supported_tools\":[\"web_search_preview\"]}";
        if (mode.equals("responses-on-chat-gateway")) chat = "{}";
        AIProvider provider = openai(mode.equals("responses") ? "/responses" : "");
        assertThat(provider.searchWeb(MORTGAGE).block()).contains(SOURCE, "Published rate");
        JsonNode body = hosted.getLast();
        if (mode.equals("chat-options")) assertThat(body.has("web_search_options")).isTrue();
        else
            assertThat(body.at("/tools/0/type").asText())
                    .isEqualTo(mode.equals("announced-tool") ? "web_search_preview" : "web_search");
        assertThat(body.toString())
                .contains(MORTGAGE.terms())
                .doesNotContain(
                        "ledger", "instructions", "previous_response_id", "private-provider-key");
        assertThat(fallback).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"ollama", "unsupported", "ignored", "disabled"})
    void sendsTheSameFreeTextQueryToSearxngWithoutForwardingCredentials(String mode) {
        nativeStatus = mode.equals("unsupported") ? 400 : 200;
        if (mode.equals("ignored")) {
            chat = CHAT_RESULT.replace("url_citation", "unknown");
            responses = "{}";
        }
        if (mode.equals("disabled"))
            card = "{\"id\":\"fixture\",\"capabilities\":{\"web_search\":false}}";
        AIProvider provider =
                mode.equals("ollama")
                        ? new OllamaAIProvider(base, "fixture", 0, 128, 5, base)
                        : openai("");
        assertThat(provider.searchWeb(MORTGAGE).block())
                .contains(SOURCE, "Published rate")
                .doesNotContain("javascript");
        assertThat(fallback)
                .singleElement()
                .satisfies(
                        uri ->
                                assertThat(uri.getQuery())
                                        .isEqualTo("format=json&q=" + MORTGAGE.terms()));
        assertThat(fallback.getFirst().getRawQuery()).contains("%26", "%25");
        assertThat(forwardedHeaders).isEmpty();
        if (mode.equals("ollama") || mode.equals("disabled")) assertThat(hosted).isEmpty();
        else assertThat(hosted).isNotEmpty();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "openai/gpt-5-search-api",
                "gpt-4o-mini-search-preview-2025-03-11",
                "model:online",
                "perplexity/sonar-pro",
                "perplexity/sonar:free",
                "model:online:free"
            })
    void rejectsConversationModelsThatBrowseAutomatically(String model) {
        assertThatThrownBy(() -> new OpenAIProvider("", model, 0, 128, 5, base + "/v1"))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("automatic web browsing");
        assertThat(hosted).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(strings = {"APPLICATION_AI_SEARXNG_BASE_URL", "APPLICATION_SEARXNG_BASE_URL"})
    void ollamaUsesTheComposeSearchUrlWithTheShippedConfiguration(String envName)
            throws IOException {
        try (AnnotationConfigApplicationContext context =
                new AnnotationConfigApplicationContext()) {
            var sources = context.getEnvironment().getPropertySources();
            sources.addFirst(
                    new SystemEnvironmentPropertySource(
                            "deployment",
                            java.util.Map.of(envName, base, "APPLICATION_AI_PROVIDER", "ollama")));
            new YamlPropertySourceLoader()
                    .load("application", new ClassPathResource("application.yml"))
                    .forEach(sources::addLast);
            context.register(AIProviderConfig.class);
            context.refresh();
            assertThat(context.getBean(AIProvider.class).searchWeb(MORTGAGE).block())
                    .contains(SOURCE);
            assertThat(fallback).hasSize(1);
            assertThat(hosted).isEmpty();
        }
    }

    @Test
    void retriesSearxngWithoutRepeatingRejectedCapabilityProbes() {
        nativeStatus = 400;
        OpenAIProvider provider = openai("");
        assertThat(provider.searchWeb(MORTGAGE).block()).contains(SOURCE);
        int probes = hosted.size();
        assertThat(probes).isPositive();
        assertThat(provider.searchWeb(MORTGAGE).block()).contains(SOURCE);
        assertThat(hosted).hasSize(probes);
        assertThat(fallback).hasSize(2);
    }

    @Test
    void acceptsCompatibleChatCitations() {
        chat =
                """
            {"choices":[{"finish_reason":"stop","message":{"content":"Published rate"}}],
             "citations":["https://statistics.example/rates"]}
            """;
        assertThat(openai("").searchWeb(MORTGAGE).block()).contains(SOURCE, "Published rate");
        assertThat(hosted).hasSize(1);
        assertThat(fallback).isEmpty();
    }

    @ParameterizedTest
    @ValueSource(ints = {60, 10})
    void usesTheConfiguredTimeoutForSlowHostedSearch(int timeoutSeconds) {
        var check =
                StepVerifier.withVirtualTime(
                                () -> {
                                    WebClient client =
                                            delayedHostedResponse(37, new AtomicInteger());
                                    return new OpenAIWebSearch(
                                                    client,
                                                    "fixture",
                                                    false,
                                                    false,
                                                    Mono.empty(),
                                                    new SearxngSearch(null),
                                                    Duration.ofSeconds(timeoutSeconds),
                                                    Duration.ofSeconds(timeoutSeconds))
                                            .search(MORTGAGE);
                                })
                        .expectSubscription()
                        .thenAwait(Duration.ofSeconds(Math.min(timeoutSeconds, 37)));
        if (timeoutSeconds == 10)
            check.expectError(AIProviderException.class).verify(Duration.ofSeconds(3));
        else
            check.assertNext(evidence -> assertThat(evidence).contains(SOURCE))
                    .expectComplete()
                    .verify(Duration.ofSeconds(3));
    }

    @ParameterizedTest
    @ValueSource(strings = {"fallback refused", "fallback wins", "hosted wins", "both unavailable"})
    void keepsOneSlowHostedRequestAliveUntilAProviderReturnsSources(String outcome) {
        SearxngSearch fallback = mock(SearxngSearch.class);
        AtomicInteger subscriptions = new AtomicInteger();
        var result =
                StepVerifier.withVirtualTime(
                                () -> {
                                    WebClient client =
                                            delayedHostedResponse(
                                                    outcome.equals("both unavailable") ? 240 : 85,
                                                    subscriptions);
                                    Mono<String> local =
                                            switch (outcome) {
                                                case "fallback wins" -> Mono.just("Local source");
                                                case "hosted wins" -> Mono.delay(
                                                                Duration.ofSeconds(40))
                                                        .thenReturn("Slow local source");
                                                default -> Mono.error(
                                                        new AIProviderException(
                                                                "SearXNG", "HTTP 403"));
                                            };
                                    when(fallback.search(MORTGAGE)).thenReturn(local);
                                    return new OpenAIWebSearch(
                                                    client,
                                                    "fixture",
                                                    false,
                                                    false,
                                                    Mono.empty(),
                                                    fallback,
                                                    Duration.ofSeconds(60),
                                                    Duration.ofSeconds(180))
                                            .search(MORTGAGE);
                                })
                        .expectSubscription()
                        .expectNoEvent(Duration.ofSeconds(59))
                        .then(() -> verifyNoInteractions(fallback))
                        .thenAwait(Duration.ofSeconds(1))
                        .then(() -> verify(fallback).search(MORTGAGE));
        switch (outcome) {
            case "fallback wins" -> result.expectNext("Local source")
                    .expectComplete()
                    .verify(Duration.ofSeconds(3));
            case "both unavailable" -> result.thenAwait(Duration.ofSeconds(120))
                    .expectError(AIProviderException.class)
                    .verify(Duration.ofSeconds(3));
            default -> result.thenAwait(Duration.ofSeconds(25))
                    .assertNext(evidence -> assertThat(evidence).contains(SOURCE))
                    .expectComplete()
                    .verify(Duration.ofSeconds(3));
        }
        assertThat(subscriptions).hasValue(1);
        verify(fallback).search(MORTGAGE);
    }

    private WebClient delayedHostedResponse(int seconds, AtomicInteger subscriptions) {
        return WebClient.builder()
                .exchangeFunction(
                        request -> {
                            subscriptions.incrementAndGet();
                            ClientResponse response =
                                    ClientResponse.create(HttpStatus.OK)
                                            .header("Content-Type", "application/json")
                                            .body(RESPONSE_RESULT)
                                            .build();
                            return Mono.delay(Duration.ofSeconds(seconds)).thenReturn(response);
                        })
                .build();
    }

    @Test
    void noUsableSourceReportsUnavailable() {
        nativeStatus = 503;
        hits = "{\"results\":[]}";
        assertThatThrownBy(() -> openai("/responses").searchWeb(MORTGAGE).block())
                .isInstanceOf(AIProviderException.class);
    }

    @Test
    void bothPlannersOfferFreeTextAndRejectMalformedQueries() throws IOException {
        var schema = JSON.createObjectNode();
        WebSearchQuery.schema(schema);
        assertThat(schema.at("/required/0").asText()).isEqualTo("query");
        assertThat(schema.path("properties").size()).isEqualTo(1);
        assertThat(schema.at("/properties/query").has("enum")).isFalse();
        assertThat(LedgerQuery.schema(JSON).at("/properties/subject/maxLength"))
                .isEqualTo(schema.at("/properties/query/maxLength"));

        String longQuery = "company or product ".repeat(30).strip();
        assertThat(
                        WebSearchQuery.parse(
                                        JSON.createObjectNode().put("query", " " + longQuery + " "))
                                .terms())
                .isEqualTo(longQuery);
        for (String invalid :
                List.of(
                        "{}",
                        "{\"query\":42}",
                        "{\"query\":\" \"}",
                        "{\"query\":\"rate\",\"extra\":true}")) {
            JsonNode arguments = JSON.readTree(invalid);
            assertThatThrownBy(() -> WebSearchQuery.parse(arguments))
                    .isInstanceOf(IllegalArgumentException.class);
        }
        assertThatThrownBy(() -> new WebSearchQuery("x".repeat(WebSearchQuery.MAX_LENGTH + 1)))
                .isInstanceOf(IllegalArgumentException.class);
    }

    @ParameterizedTest
    @ValueSource(booleans = {true, false})
    void onlyTheIndependentPublicDraftReachesEitherTransport(boolean tools) {
        AIProvider provider = mock(AIProvider.class);
        AIProvider searchProvider =
                tools
                        ? openai("/responses")
                        : new OllamaAIProvider(base, "fixture", 0, 128, 5, base);
        when(provider.searchWeb(any()))
                .thenAnswer(call -> searchProvider.searchWeb(call.getArgument(0)));
        FinancialContextBuilder ledger = mock(FinancialContextBuilder.class);
        when(ledger.lookup(eq(777L), eq(Locale.ENGLISH), any(), eq(true)))
                .thenReturn(
                        new ConversationLedger(
                                "Crédit & Habitat mortgage 180000 EUR at 4.2%", List.of()));
        when(provider.inputTokenBudget()).thenReturn(32000);
        when(provider.supportsToolChat()).thenReturn(tools);
        AgentTools.Call call =
                new AgentTools.Call(
                        "s",
                        "web_search",
                        JSON.createObjectNode().put("query", MORTGAGE.terms()).toString());
        AgentTools.Call invalid = new AgentTools.Call("p", "web_search", "{\"query\":null}");
        if (tools) {
            when(provider.toolChat(any(), any(), anyInt()))
                    .thenReturn(
                            Mono.just(
                                    new AgentTools.Step(
                                            List.of(new AgentTools.Call("a", "accounts", "{}")),
                                            List.of())),
                            Mono.just(new AgentTools.Step(List.of(invalid, call), List.of())),
                            Mono.just(new AgentTools.Step(List.of(), List.of())));
        } else {
            when(provider.sendStructuredPrompt(anyString(), anyString(), any()))
                    .thenReturn(
                            Mono.just(
                                    "{\"focus\":\"accounts\",\"period\":\"current\",\"subject\":\"\"}"),
                            Mono.just(
                                    JSON.createObjectNode()
                                            .put("focus", "web_search")
                                            .put("period", "current")
                                            .put("subject", MORTGAGE.terms())
                                            .toString()),
                            Mono.just(
                                    "{\"focus\":\"none\",\"period\":\"current\",\"subject\":\"\"}"));
        }
        if (tools)
            when(provider.sendStructuredPrompt(anyString(), anyString(), any()))
                    .thenReturn(
                            Mono.just(
                                    "{\"focus\":\"none\",\"period\":\"current\",\"subject\":\"\"}"));
        String publicTerms = "current 20-year mortgage rates France";
        org.mockito.Mockito.doAnswer(
                        inv -> {
                            assertThat((String) inv.getArgument(0))
                                    .isEqualTo(
                                            "I owe €180,000 at 4.2%. Compare with 20-year mortgage rates in France");
                            assertThat((String) inv.getArgument(1))
                                    .doesNotContain(
                                            "private history",
                                            "Crédit & Habitat",
                                            "Private instructions");
                            return Mono.just(
                                    JSON.createObjectNode()
                                            .put("automatic", true)
                                            .put("query", publicTerms)
                                            .toString());
                        })
                .when(provider)
                .sendStructuredPrompt(
                        anyString(),
                        org.mockito.ArgumentMatchers.startsWith("Draft one minimal"),
                        any());
        when(provider.chat(any()))
                .thenAnswer(
                        invocation -> {
                            ChatInput input = invocation.getArgument(0);
                            assertThat(input.instructions())
                                    .contains(
                                            SOURCE,
                                            "Crédit &amp; Habitat mortgage 180000 EUR at 4.2%");
                            assertThat(input.turns().toString())
                                    .contains(
                                            "20-year mortgage rates in France", "private history");
                            return Mono.just("Current rate: " + SOURCE);
                        });
        AIRequestLimits limits = new AIRequestLimits();
        LedgerChatAgent agent =
                new LedgerChatAgent(
                        provider,
                        new AIContextBudget(provider, JSON),
                        ledger,
                        JSON,
                        limits,
                        mock(TransactionEditService.class),
                        mock(AttachmentReader.class));
        AIDto.Message result =
                agent.answer(
                        777L,
                        AIDto.ChatRequest.builder()
                                .includeFullContext(true)
                                .question(
                                        "I owe €180,000 at 4.2%. Compare with 20-year mortgage rates in France")
                                .build(),
                        Locale.ENGLISH,
                        "Private instructions",
                        List.of(
                                AIDto.Message.builder()
                                        .role("user")
                                        .content("private history")
                                        .build()),
                        3,
                        limits.deadline());
        assertThat(result.getContent()).contains(SOURCE);
        assertThat(result.getActivity())
                .anyMatch(
                        step ->
                                "web_search".equals(step.tool())
                                        && "done".equals(step.status())
                                        && publicTerms.equals(step.subject()));
        if (tools) {
            assertThat(hosted)
                    .singleElement()
                    .satisfies(
                            body -> {
                                assertThat(body.toString())
                                        .contains(publicTerms)
                                        .doesNotContain(
                                                "private history",
                                                "Private instructions",
                                                "Crédit",
                                                "180000",
                                                "4.2%");
                                assertThat(body.path("input").isTextual()).isTrue();
                            });
            assertThat(fallback).isEmpty();
        } else
            assertThat(fallback)
                    .singleElement()
                    .satisfies(
                            uri ->
                                    assertThat(uri.getQuery())
                                            .isEqualTo("format=json&q=" + publicTerms));
    }
}
