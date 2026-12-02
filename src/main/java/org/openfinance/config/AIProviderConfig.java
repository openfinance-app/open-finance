package org.openfinance.config;

import lombok.extern.slf4j.Slf4j;
import org.openfinance.service.ai.AIProvider;
import org.openfinance.service.ai.ConfiguredAIProvider;
import org.openfinance.service.ai.OllamaAIProvider;
import org.openfinance.service.ai.OpenAIProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;

/**
 * Spring configuration that selects and wires the active {@link AIProvider} based on the {@code
 * application.ai.provider} property.
 *
 * <p>Supported provider values:
 *
 * <ul>
 *   <li>{@code ollama} (default) — local Ollama instance
 *   <li>{@code openai} — OpenAI API (or compatible endpoint)
 * </ul>
 *
 * @since Sprint 11+ — AI Provider Abstraction (Langchain4J)
 */
@Configuration
@Slf4j
public class AIProviderConfig {

    // ---- provider selector ----
    @Value("${application.ai.provider:ollama}")
    private String providerName;

    // ---- Ollama settings ----
    @Value("${application.ai.ollama.base-url:http://localhost:11434}")
    private String ollamaBaseUrl;

    @Value("${application.ai.ollama.model:llama3.2:3b}")
    private String ollamaModel;

    @Value("${application.ai.ollama.temperature:0.7}")
    private double ollamaTemperature;

    @Value("${application.ai.max-output-tokens:${application.ai.ollama.max-tokens:0}}")
    private int ollamaMaxTokens;

    @Value("${application.ai.ollama.timeout-seconds:600}")
    private int ollamaTimeout;

    @Value("${application.ai.max-context-tokens:${application.ai.ollama.max-context-tokens:8192}}")
    private int ollamaContextFallback = 8192;

    @Value("${application.ai.searxng.base-url}")
    private String searxngBaseUrl;

    // ---- OpenAI settings ----
    @Value(
            "${application.ai.max-context-tokens:${application.ai.openai.max-context-tokens:128000}}")
    private int openaiContextFallback = 128000;

    @Value("${application.ai.openai.api-key:}")
    private String openaiApiKey;

    @Value("${application.ai.openai.model:gpt-4o-mini}")
    private String openaiModel;

    @Value("${application.ai.openai.temperature:0.7}")
    private double openaiTemperature;

    @Value("${application.ai.max-output-tokens:${application.ai.openai.max-tokens:0}}")
    private int openaiMaxTokens;

    @Value("${application.ai.openai.timeout-seconds:60}")
    private int openaiTimeout;

    @Value("${application.ai.openai.web-search-timeout-seconds:300}")
    private int hostedSearchTimeout;

    @Value("${application.ai.openai.base-url:}")
    private String openaiBaseUrl;

    @Bean("aiProvider")
    public ConfiguredAIProvider configuredAIProvider() {
        return new ConfiguredAIProvider(aiProvider());
    }

    /** Creates the active provider using the runtime configuration. */
    public AIProvider aiProvider() {
        String selected = providerName.trim().toLowerCase();
        log.info("Configuring AI provider: {}", selected);

        return switch (selected) {
            case "openai" -> new OpenAIProvider(
                    openaiApiKey,
                    openaiModel,
                    openaiTemperature,
                    openaiMaxTokens,
                    openaiTimeout,
                    openaiBaseUrl,
                    openaiContextFallback,
                    searxngBaseUrl,
                    hostedSearchTimeout);
            case "ollama" -> new OllamaAIProvider(
                    ollamaBaseUrl,
                    ollamaModel,
                    ollamaTemperature,
                    ollamaMaxTokens,
                    ollamaTimeout,
                    (searxngBaseUrl == null || searxngBaseUrl.isBlank()) ? null : searxngBaseUrl,
                    ollamaContextFallback);
            default -> throw new IllegalStateException(
                    "Unknown AI provider: '" + selected + "'. Supported values: ollama, openai");
        };
    }
}
