package org.openfinance.service.ai;

import reactor.core.publisher.Flux;
import reactor.core.publisher.Mono;

/**
 * Abstraction for AI language model providers.
 *
 * <p>Implementations wrap a specific AI backend (Ollama, OpenAI, etc.) and expose a uniform
 * interface for sending prompts and checking availability. The active implementation is selected at
 * startup via the {@code application.ai.provider} configuration property.
 *
 * <p><strong>SecurityContext caveat:</strong> this app uses the servlet/MVC security stack
 * ({@code @EnableWebSecurity}); {@code SecurityContextHolder} is {@code ThreadLocal}-based and only
 * valid on the originating servlet thread. Callers (e.g. {@code AIService}) resolve everything they
 * need from the security context <em>before</em> invoking these methods and {@code .block()} the
 * result, so no thread-hopping issue exists today. Implementations of this interface must not read
 * {@code SecurityContextHolder} inside a {@code Mono}/{@code Flux} operator (e.g. {@code
 * .map}/{@code .flatMap}) — those can run on the underlying {@code WebClient}'s Reactor Netty
 * event-loop threads, where the calling thread's ThreadLocal context is not present. Pass any
 * required security-derived values in as method parameters instead.
 *
 * @since Sprint 11+ — AI Provider Abstraction (Langchain4J)
 */
public interface AIProvider {

    /** Exact request framing, used to budget input before sending a chat request. */
    default String instructions(String context) {
        return context;
    }

    /**
     * Sends a prompt with financial context and returns the complete response.
     *
     * @param prompt User question or instruction
     * @param context Financial context to include in the system message
     * @return Mono emitting the AI-generated response text
     */
    Mono<String> sendPrompt(String prompt, String context);

    /** A single document image, with no conversation, ledger, or callable tools. */
    default Mono<String> readImage(String mediaType, byte[] image) {
        return Mono.error(new AIProviderException(getProviderName(), "Image reading unavailable"));
    }

    /** Looks up a free-text query through the configured search provider. */
    default Mono<String> searchWeb(WebSearchQuery query) {
        return Mono.error(new AIProviderException(getProviderName(), "Public search unavailable"));
    }

    /** Input allowance for this model after reserving room for the reply. */
    int inputTokenBudget();

    /** Conservative token estimate for plain chat, without the structured-output schema. */
    default int chatTextTokens(String text) {
        return text.getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
    }

    /** Multi-turn ledger conversation without external tools or a structured-output schema. */
    Mono<String> chat(ChatInput input);

    default boolean supportsToolChat() {
        return false;
    }

    default Mono<AgentTools.Step> toolChat(
            ChatInput input, java.util.List<AgentTools.Round> rounds, int allowance) {
        return Mono.error(new AgentTools.Unsupported());
    }

    /** Task-specific JSON output without advisor prose or external tools. */
    Mono<String> sendStructuredPrompt(
            String prompt, String context, com.fasterxml.jackson.databind.JsonNode schema);

    /**
     * Streams the AI response in real-time as it is generated.
     *
     * @param prompt User question or instruction
     * @param context Financial context to include in the system message
     * @return Flux emitting response chunks
     */
    Flux<String> streamResponse(String prompt, String context);

    /**
     * Checks whether the underlying AI service is reachable and ready.
     *
     * @return Mono emitting {@code true} if the service is available
     */
    Mono<Boolean> isAvailable();

    /**
     * Returns a human-readable name for this provider (e.g. "Ollama", "OpenAI").
     *
     * @return provider display name
     */
    String getProviderName();
}
