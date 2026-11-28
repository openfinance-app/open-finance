package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;

/** The free-text query selected for a web lookup, shared by all search transports. */
public record WebSearchQuery(String terms) {
    public static final int MAX_LENGTH = 2000;

    public WebSearchQuery {
        if (terms == null || terms.isBlank())
            throw new IllegalArgumentException("A web search query is required");
        terms = terms.strip();
        if (terms.length() > MAX_LENGTH)
            throw new IllegalArgumentException("Web search query is too long");
    }

    boolean usesOnlyTermsFrom(String previous) {
        List<String> submitted =
                Arrays.asList(previous.strip().toLowerCase(Locale.ROOT).split("\\s+"));
        List<String> proposed = Arrays.asList(terms.toLowerCase(Locale.ROOT).split("\\s+"));
        return submitted.containsAll(proposed);
    }

    static WebSearchQuery parse(JsonNode arguments) {
        if (arguments == null || !arguments.isObject() || arguments.size() != 1)
            throw new IllegalArgumentException("Expected a query argument");
        return new WebSearchQuery(arguments.path("query").textValue());
    }

    static void schema(ObjectNode schema) {
        schema.put("type", "object").put("additionalProperties", false);
        schema.putObject("properties")
                .putObject("query")
                .put("type", "string")
                .put("minLength", 1)
                .put("maxLength", MAX_LENGTH)
                .put(
                        "description",
                        "Minimal search terms. Keep personal details out unless essential to the requested lookup.");
        schema.putArray("required").add("query");
    }
}
