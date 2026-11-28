package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Map;
import java.util.NoSuchElementException;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.reactive.function.client.WebClientResponseException;
import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;
import reactor.core.publisher.Sinks;

/** Runs the selected search query against hosted tools, with SearXNG as fallback. */
@Slf4j
final class OpenAIWebSearch {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String OPTIONS = "web_search_options";
    private static final String SEARCH = "web_search";
    private final WebClient client;
    private final String model;
    private final Duration fallbackDelay;
    private final Duration hostedTimeout;

    private record Mode(boolean chat, String tool) {}

    private final Mono<List<Mode>> modes;
    private final SearxngSearch fallback;
    // Capability rejections are per configured endpoint/model. Never cache a query or a result.
    private final Map<Mode, Long> rejectedUntil = new ConcurrentHashMap<>();

    OpenAIWebSearch(
            WebClient client,
            String model,
            boolean chat,
            boolean openRouter,
            Mono<JsonNode> metadata,
            SearxngSearch fallback,
            Duration fallbackDelay,
            Duration hostedTimeout) {
        this.client = client;
        this.model = model;
        this.fallbackDelay = fallbackDelay;
        this.hostedTimeout = hostedTimeout;
        this.fallback = fallback;
        modes =
                metadata.timeout(Duration.ofSeconds(2))
                        .onErrorResume(error -> Mono.empty())
                        .defaultIfEmpty(JSON.createObjectNode())
                        .map(card -> searchModes(card, chat, openRouter))
                        .cache(Duration.ofMinutes(5));
    }

    static boolean announcesSearch(JsonNode card) {
        return card.path("capabilities").path(SEARCH).isBoolean()
                || !advertisedTool(card).isEmpty()
                || card.path("supported_tools").isArray();
    }

    private List<Mode> searchModes(JsonNode card, boolean chat, boolean openRouter) {
        JsonNode capability = card.path("capabilities").path(SEARCH);
        if (capability.isBoolean() && !capability.booleanValue()) return List.of();

        Set<Mode> candidates = new LinkedHashSet<>();
        String advertised = advertisedTool(card);
        if (advertised.isEmpty() && !openRouter && card.path("supported_tools").isArray())
            return List.of();
        if (!advertised.isEmpty())
            candidates.add(new Mode(OPTIONS.equals(advertised) || chat, advertised));
        String tool = openRouter ? "openrouter:web_search" : SEARCH;
        if (chat && !openRouter) candidates.add(new Mode(true, OPTIONS));
        candidates.add(new Mode(chat, tool));
        // A gateway may serve normal chat completions and reserve hosted tools for Responses.
        if (chat)
            candidates.add(
                    new Mode(
                            false,
                            (advertised.isEmpty() || OPTIONS.equals(advertised))
                                    ? tool
                                    : advertised));
        return List.copyOf(candidates);
    }

    private static String advertisedTool(JsonNode card) {
        for (String field :
                List.of("supported_tools", "tools", "capabilities", "supported_parameters")) {
            JsonNode values = card.path(field);
            for (JsonNode value : values) {
                String name = value.isTextual() ? value.asText() : value.path("type").asText();
                if (Set.of(SEARCH, "web_search_preview", "openrouter:web_search", OPTIONS)
                        .contains(name)) return name;
            }
            if (values.path(SEARCH).asBoolean()) return SEARCH;
        }
        return "";
    }

    Mono<String> search(WebSearchQuery query) {
        Mono<String> hosted =
                modes.flatMapMany(Flux::fromIterable)
                        .concatMap(mode -> lookup(mode, query), 1)
                        .next()
                        .timeout(hostedTimeout)
                        .onErrorResume(
                                error -> {
                                    log.warn(
                                            "Hosted web search failed ({})",
                                            error.getClass().getSimpleName());
                                    return Mono.empty();
                                });
        Mono<String> local =
                Mono.defer(
                        () -> {
                            log.info("Starting SearXNG fallback for web search");
                            return fallback.search(query);
                        });
        if (fallbackDelay.compareTo(hostedTimeout) >= 0) return hosted.switchIfEmpty(local);

        // Keep one hosted subscription alive while the fallback searches for the same terms.
        // A fast rejection starts the fallback immediately. A slow lookup can still win after
        // the fallback has failed, until the hosted timeout or the caller's deadline.
        return Mono.defer(
                        () -> {
                            Sinks.Empty<Void> hostedUnavailable = Sinks.empty();
                            Mono<String> primary =
                                    hosted.doOnSuccess(
                                            result -> {
                                                if (result == null)
                                                    hostedUnavailable.tryEmitEmpty();
                                            });
                            Mono<Void> startFallback =
                                    Mono.firstWithSignal(
                                            hostedUnavailable.asMono(),
                                            Mono.delay(fallbackDelay).then());
                            return Mono.firstWithValue(primary, startFallback.then(local));
                        })
                .onErrorMap(
                        NoSuchElementException.class,
                        error ->
                                new AIProviderException(
                                        "Web search", "Both search providers unavailable"));
    }

    private Mono<String> lookup(Mode mode, WebSearchQuery query) {
        Long retryAt = rejectedUntil.get(mode);
        if (retryAt != null && retryAt - System.nanoTime() > 0) return Mono.empty();
        String prompt =
                "Search the web for "
                        + query.terms()
                        + ". Cite current sources and publication dates.";
        ObjectNode body = JSON.createObjectNode().put("model", model);
        if (mode.chat())
            body.putArray("messages").addObject().put("role", "user").put("content", prompt);
        else body.put("store", false).put("input", prompt);
        if (OPTIONS.equals(mode.tool())) body.putObject(OPTIONS);
        else {
            body.putArray("tools").addObject().put("type", mode.tool());
            if (!mode.chat() && SEARCH.equals(mode.tool())) body.put("tool_choice", "required");
        }
        return client.post()
                .uri(mode.chat() ? "/chat/completions" : "/responses")
                .bodyValue(body)
                .retrieve()
                .bodyToMono(JsonNode.class)
                .mapNotNull(response -> evidence(response, mode.chat()))
                .onErrorResume(
                        WebClientResponseException.class,
                        error -> {
                            if (!Set.of(400, 404, 405, 422, 501)
                                    .contains(error.getStatusCode().value()))
                                return Mono.error(error);
                            rejectedUntil.put(
                                    mode, System.nanoTime() + Duration.ofMinutes(5).toNanos());
                            return Mono.empty();
                        });
    }

    private String evidence(JsonNode response, boolean chat) {
        // Some compatible servers silently ignore unknown tools. Only accept source-backed output.
        Set<String> sources = new LinkedHashSet<>();
        StringBuilder summary = new StringBuilder();
        if (response.hasNonNull("error")) return null;
        if (chat) {
            JsonNode choice = response.path("choices").path(0);
            if (!"stop".equals(choice.path("finish_reason").asText())) return null;
            JsonNode message = choice.path("message");
            summary.append(message.path("content").asText(""));
            citations(message, sources);
            for (JsonNode url : response.path("citations")) addSource(sources, url.asText());
            for (JsonNode hit : response.path("search_results"))
                addSource(sources, hit.path("url").asText());
        } else {
            if (!"completed".equals(response.path("status").asText())) return null;
            for (JsonNode item : response.path("output")) {
                if ("web_search_call".equals(item.path("type").asText())) {
                    for (JsonNode source : item.path("action").path("sources"))
                        addSource(sources, source.path("url").asText());
                }
                for (JsonNode part : item.path("content")) {
                    if (!"output_text".equals(part.path("type").asText())) continue;
                    summary.append(part.path("text").asText());
                    citations(part, sources);
                }
            }
        }
        if (sources.isEmpty() || summary.toString().isBlank()) return null;
        return String.join("\n", sources) + "\n" + SearxngSearch.bounded(summary.toString(), 2400);
    }

    private void citations(JsonNode part, Set<String> sources) {
        for (JsonNode annotation : part.path("annotations")) {
            if (!"url_citation".equals(annotation.path("type").asText())) continue;
            JsonNode citation =
                    annotation.has("url_citation") ? annotation.get("url_citation") : annotation;
            addSource(sources, citation.path("url").asText());
        }
    }

    private void addSource(Set<String> sources, String url) {
        if (sources.size() < 5 && SearxngSearch.publicLink(url)) sources.add(url);
    }
}
