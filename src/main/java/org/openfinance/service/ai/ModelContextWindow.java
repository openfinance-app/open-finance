package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import java.time.Duration;
import java.util.Map;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import lombok.extern.slf4j.Slf4j;
import org.springframework.web.reactive.function.client.WebClient;
import reactor.core.publisher.Mono;

/** Per-endpoint, per-model context and output limits. Only model metadata is cached. */
@Slf4j
final class ModelContextWindow {
    // Leave room for a useful answer when packing evidence. This is not a generation limit.
    private static final int REPLY_HEADROOM = 2048;

    record Limits(int window, int reply) {
        int input() {
            int reserve = reply > 0 ? Math.min(reply, REPLY_HEADROOM) : REPLY_HEADROOM;
            return window - Math.min(reserve, window / 2);
        }

        Limits forInput(int estimatedTokens) {
            if (reply <= 0) return this;
            int remaining = window - estimatedTokens - 16; // Allow for provider message framing.
            // For an unknown tokenizer the byte estimate can exceed the entire window.
            // Let the server count this request with the same headroom used to pack input.
            if (remaining <= 0) remaining = window - input();
            return remaining < reply ? new Limits(window, remaining) : this;
        }
    }

    record Advertised(Integer window, Integer reply) {
        boolean complete() {
            return window != null && reply != null;
        }

        Advertised fillFrom(Advertised other) {
            return new Advertised(
                    window != null ? window : other.window, reply != null ? reply : other.reply);
        }
    }

    private static final Advertised UNKNOWN = new Advertised(null, null);
    private static final Pattern NUM_CTX = Pattern.compile("(?im)^\\h*num_ctx\\h+(\\d+)\\h*$");
    private static final Pattern NUM_PREDICT =
            Pattern.compile("(?im)^\\h*num_predict\\h+(-?\\d+)\\h*$");
    private final Mono<Limits> limits;

    ModelContextWindow(
            String model,
            int windowFallback,
            int replyFallback,
            Mono<Advertised> preferred,
            Mono<Advertised> supplemental) {
        if (windowFallback <= 1 || replyFallback < 0)
            throw new IllegalArgumentException("Invalid AI context or output fallback");
        this.limits =
                metadata(preferred)
                        .flatMap(
                                first ->
                                        first.complete()
                                                ? Mono.just(first)
                                                : metadata(supplemental).map(first::fillFrom))
                        .cache(
                                found -> Duration.ofSeconds(found.complete() ? 300 : 30),
                                error -> Duration.ZERO,
                                () -> Duration.ZERO)
                        .map(
                                found -> {
                                    int window =
                                            found.window() != null
                                                    ? found.window()
                                                    : windowFallback;
                                    int reply =
                                            found.reply() != null ? found.reply() : replyFallback;
                                    log.debug(
                                            "Model {} context {}, output {} (announced: {})",
                                            model,
                                            window,
                                            reply,
                                            found);
                                    return new Limits(window, reply);
                                });
    }

    private static Mono<Advertised> metadata(Mono<Advertised> lookup) {
        return lookup.timeout(Duration.ofMillis(1500))
                .onErrorReturn(UNKNOWN)
                .defaultIfEmpty(UNKNOWN);
    }

    Mono<Limits> limits() {
        return limits;
    }

    int inputBudget() {
        return limits.block().input();
    }

    private static Integer positive(JsonNode node) {
        if (node.isIntegralNumber() && node.canConvertToInt() && node.intValue() > 0)
            return node.intValue();
        return node.isTextual() ? positive(node.textValue()) : null;
    }

    private static Integer positive(String value) {
        if (!value.matches("[0-9]{1,10}")) return null;
        long n = Long.parseLong(value);
        return n > 0 && n <= Integer.MAX_VALUE ? (int) n : null;
    }

    private static Integer window(JsonNode node) {
        Integer n = positive(node);
        return n != null && n > 1 ? n : null;
    }

    private static Integer lower(Integer first, Integer second) {
        if (first == null) return second;
        return second == null ? first : Math.min(first, second);
    }

    static Advertised openAiLimits(JsonNode model) {
        JsonNode provider = model.path("top_provider");
        Integer context = window(provider.path("context_length"));
        for (String field :
                new String[] {
                    "max_model_len", "context_length", "context_window", "max_context_length"
                }) context = lower(context, window(model.path(field)));
        Integer reply = positive(provider.path("max_completion_tokens"));
        for (String field : new String[] {"max_output_tokens", "max_completion_tokens"})
            reply = lower(reply, positive(model.path(field)));
        return new Advertised(context, reply);
    }

    static ModelContextWindow ollama(
            WebClient client, String model, int windowFallback, int replyFallback) {
        Mono<Advertised> loaded =
                client.get()
                        .uri("/api/ps")
                        .retrieve()
                        .bodyToMono(JsonNode.class)
                        .map(
                                response -> {
                                    for (JsonNode item : response.path("models"))
                                        if (matchesModel(model, item))
                                            return new Advertised(
                                                    window(item.path("context_length")), null);
                                    return UNKNOWN;
                                });
        Mono<Advertised> details =
                client.post()
                        .uri("/api/show")
                        .bodyValue(Map.of("model", model))
                        .retrieve()
                        .bodyToMono(JsonNode.class)
                        .map(ModelContextWindow::ollamaModelLimits);
        return new ModelContextWindow(model, windowFallback, replyFallback, loaded, details);
    }

    static boolean matchesModel(String model, JsonNode candidate) {
        String name = candidate.path("name").asText(candidate.path("model").asText());
        String expected =
                model.lastIndexOf(':') > model.lastIndexOf('/') ? model : model + ":latest";
        return model.equals(name) || expected.equals(name);
    }

    private static Advertised ollamaModelLimits(JsonNode model) {
        JsonNode info = model.path("model_info");
        Integer maximum =
                window(info.path(info.path("general.architecture").asText() + ".context_length"));
        String parameters = model.path("parameters").asText();
        Matcher context = NUM_CTX.matcher(parameters);
        if (context.find()) {
            Integer setting = positive(context.group(1));
            if (setting != null && setting > 1) maximum = lower(maximum, setting);
        }
        Matcher output = NUM_PREDICT.matcher(parameters);
        Integer reply = null;
        if (output.find()) {
            String value = output.group(1);
            // Negative Ollama modes delegate generation length to the server.
            if (value.equals("-1") || value.equals("-2")) reply = 0;
            else reply = positive(value);
        }
        return new Advertised(maximum, reply);
    }
}
