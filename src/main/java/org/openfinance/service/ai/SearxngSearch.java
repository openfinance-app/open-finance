package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import java.net.URI;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.reactive.function.client.WebClientResponseException;
import reactor.core.publisher.Mono;

/** Sends the selected query to SearXNG using a client independent of the model endpoint. */
@Slf4j
final class SearxngSearch {
    private final WebClient client;

    SearxngSearch(String baseUrl) {
        client = baseUrl == null || baseUrl.isBlank() ? null : WebClient.create(baseUrl);
    }

    Mono<String> search(WebSearchQuery query) {
        if (client == null) return Mono.error(unavailable());
        return client.get()
                .uri(
                        uri ->
                                uri.path("/search")
                                        .queryParam("format", "json")
                                        .queryParam("q", "{query}")
                                        .build(query.terms()))
                .retrieve()
                .bodyToMono(JsonNode.class)
                .flatMap(
                        response -> {
                            List<String> hits = new ArrayList<>();
                            for (JsonNode hit : response.path("results")) {
                                String url = hit.path("url").asText();
                                if (!publicLink(url)) continue;
                                hits.add(
                                        bounded(hit.path("title").asText(), 160)
                                                + " "
                                                + url
                                                + "\n"
                                                + bounded(hit.path("content").asText(), 450));
                                if (hits.size() == 5) break;
                            }
                            return hits.isEmpty()
                                    ? Mono.empty()
                                    : Mono.just(String.join("\n", hits));
                        })
                .timeout(Duration.ofSeconds(10))
                .switchIfEmpty(Mono.error(unavailable()))
                .onErrorMap(
                        error -> {
                            // The exception message can contain the outgoing query in the request
                            // URL.
                            if (error instanceof WebClientResponseException.Forbidden) {
                                log.warn(
                                        "SearXNG refused JSON search (HTTP 403). Check access and search.formats in the active settings.yml.");
                            } else
                                log.warn(
                                        "SearXNG search unavailable ({})",
                                        error.getClass().getSimpleName());
                            return unavailable();
                        });
    }

    static boolean publicLink(String url) {
        if (url.length() > 2000) return false;
        try {
            URI uri = URI.create(url);
            return ("https".equals(uri.getScheme()) || "http".equals(uri.getScheme()))
                    && uri.getHost() != null
                    && uri.getUserInfo() == null;
        } catch (IllegalArgumentException invalid) {
            return false;
        }
    }

    static String bounded(String text, int max) {
        return text.substring(0, Math.min(max, text.length()));
    }

    private static AIProviderException unavailable() {
        return new AIProviderException("Web search", "Public search results unavailable");
    }
}
