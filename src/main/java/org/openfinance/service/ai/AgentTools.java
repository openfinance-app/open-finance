package org.openfinance.service.ai;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.json.JsonReadFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.function.ToIntFunction;
import java.util.regex.Pattern;
import java.util.stream.IntStream;
import org.springframework.web.reactive.function.client.WebClientResponseException;

/**
 * Stateless provider tool protocol. Replay model calls with their original IDs and matching tool
 * results.
 */
public final class AgentTools {
    private static final ObjectMapper JSON = new ObjectMapper();
    private static final String DIRECT_REPLY = "answer_without_lookup";
    private static final Pattern OBJECT_PREFIX = Pattern.compile("^\\[?\\s*\\{\\s*['\"]");
    // For recognizing misplaced calls only. Real tool arguments still use the provider parser.
    private static final ObjectReader TEXT_TOOL_CALL =
            JSON.reader()
                    .with(JsonReadFeature.ALLOW_BACKSLASH_ESCAPING_ANY_CHARACTER.mappedFeature())
                    .with(JsonReadFeature.ALLOW_SINGLE_QUOTES.mappedFeature());

    public enum Wire {
        CHAT_COMPLETIONS,
        RESPONSES,
        OLLAMA
    }

    public record Call(String id, String name, String arguments) {}

    /** Tool turns carry typed calls and protocol replay. The reply is generated separately. */
    public record Step(List<Call> calls, List<JsonNode> replay) {
        public boolean requestsDirectReply() {
            return calls.size() == 1 && DIRECT_REPLY.equals(calls.getFirst().name());
        }

        /** Only provider-designated public summaries may cross the API boundary. */
        public List<String> publicSummaries() {
            List<String> summaries = new ArrayList<>();
            for (JsonNode item : replay) {
                if (!"reasoning".equals(item.path("type").asText())) continue;
                for (JsonNode part : item.path("summary")) {
                    String text = part.path("text").asText("").strip();
                    if ("summary_text".equals(part.path("type").asText()) && !text.isEmpty())
                        summaries.add(text);
                }
            }
            return summaries;
        }
    }

    public record Round(Step step, List<String> outputs) {}

    public static final class Unsupported extends RuntimeException {}

    public static final class ContextFull extends RuntimeException {}

    private AgentTools() {}

    /** Reject standalone invocations and broken JSON objects from the final, tool-free writer. */
    static boolean requiresReplyRetry(String content) {
        String text = content.strip();
        if (text.startsWith("```") && text.endsWith("```")) {
            int line = text.indexOf('\n');
            if (line < 0 || line >= text.length() - 3) return false;
            text = text.substring(line + 1, text.length() - 3).strip();
        }
        if (text.startsWith("<tool_call>") && text.endsWith("</tool_call>")) {
            text =
                    text.substring("<tool_call>".length(), text.length() - "</tool_call>".length())
                            .strip();
        }
        if (!text.startsWith("{") && !text.startsWith("[")) return false;
        try (JsonParser parser = TEXT_TOOL_CALL.createParser(text)) {
            JsonNode payload = TEXT_TOOL_CALL.readTree(parser);
            // A complete JSON example followed by an explanation is an ordinary reply.
            if (!text.substring((int) parser.currentLocation().getCharOffset()).isBlank())
                return false;
            if (payload.size() == 1 && payload.has("tool_calls"))
                payload = payload.get("tool_calls");
            if (!payload.isArray()) return isFunctionRecord(payload);
            if (payload.isEmpty()) return false;
            for (JsonNode item : payload) if (!isFunctionRecord(item)) return false;
            return true;
        } catch (IOException malformed) {
            return OBJECT_PREFIX.matcher(text).find();
        }
    }

    private static boolean isFunctionRecord(JsonNode item) {
        JsonNode function = item;
        if (item.size() == 1 && item.has("function_call")) function = item.get("function_call");
        if (item.has("function")
                && (item.size() == 1 || "function".equals(item.path("type").asText()))) {
            function = item.get("function");
        }
        JsonNode args =
                function.has("parameters")
                        ? function.get("parameters")
                        : function.path("arguments");
        return function.path("name").isTextual()
                && (args.isObject() || args.isTextual())
                && (function.size() == 2 || "function_call".equals(function.path("type").asText()));
    }

    public static boolean unsupported(Throwable error) {
        if (!(error instanceof WebClientResponseException http)) return false;
        int status = http.getStatusCode().value();
        String text = http.getResponseBodyAsString().toLowerCase(Locale.ROOT);
        return (status == 400 || status == 422 || status == 501)
                && (text.contains("tool") || text.contains("function calling"))
                && (text.contains("support")
                        || text.contains("unknown")
                        || text.contains("unrecognized")
                        || text.contains("not allowed")
                        || text.contains("not permitted")
                        || text.contains("extra_forbidden"));
    }

    public static boolean prepare(
            Wire wire,
            ObjectNode body,
            ChatInput chat,
            List<Round> rounds,
            int allowance,
            ToIntFunction<String> tokens) {
        ArrayNode tools = body.putArray("tools");
        if (wire == Wire.OLLAMA && rounds.isEmpty()) addDirectReply(tools);
        for (LedgerQuery.Section section : LedgerQuery.Section.values()) {
            if (section == LedgerQuery.Section.NONE) continue;
            function(tools, wire, section.toolName(), section.description())
                    .setAll(parameters(section));
        }
        WebSearchQuery.schema(
                function(
                        tools,
                        wire,
                        "web_search",
                        "Search the web for information and sources relevant to the user’s question."));
        EditTransactionTool.schema(
                function(tools, wire, EditTransactionTool.NAME, EditTransactionTool.DESCRIPTION));
        AttachmentQuery.schema(
                function(tools, wire, AttachmentQuery.NAME, AttachmentQuery.DESCRIPTION));
        ArrayNode messages =
                JSON.valueToTree(wire == Wire.RESPONSES ? chat.turns() : chat.messages());
        body.set(wire == Wire.RESPONSES ? "input" : "messages", messages);
        if (wire == Wire.RESPONSES) {
            body.put("instructions", chat.instructions());
            body.putArray("include").add("reasoning.encrypted_content");
        }
        List<ObjectNode> slots = new ArrayList<>();
        List<String> results = new ArrayList<>();
        for (Round round : rounds) {
            round.step().replay().forEach(messages::add);
            for (int i = 0; i < round.step().calls().size(); i++) {
                Call call = round.step().calls().get(i);
                ObjectNode output = messages.addObject();
                if (wire == Wire.RESPONSES)
                    output.put("type", "function_call_output")
                            .put("call_id", call.id())
                            .put("output", "");
                else {
                    output.put("role", "tool").put("content", "");
                    if (wire == Wire.OLLAMA) output.put("tool_name", call.name());
                    else output.put("tool_call_id", call.id());
                }
                slots.add(output);
                results.add(round.outputs().get(i));
            }
        }
        // Account for tool schemas, all replayed reasoning/calls, and JSON escaping of tool data.
        int remaining = allowance - tokens.applyAsInt(body.toString()) - 128;
        // Prefer dropping older exchanges to abandoning native tools. Keep the latest question
        // and complete tool-call/reply pairs from this turn.
        int history = chat.turns().size() - 1;
        int firstHistory = wire == Wire.RESPONSES ? 0 : 1;
        while (remaining < 0 && history >= 2) {
            messages.remove(firstHistory);
            messages.remove(firstHistory);
            history -= 2;
            remaining = allowance - tokens.applyAsInt(body.toString()) - 128;
        }
        if (remaining < 512) {
            // Keep every tool and argument available on small local models. Drop redundant
            // schema prose before sacrificing a completed lookup or the latest user message.
            for (JsonNode tool : tools) {
                JsonNode function = wire == Wire.RESPONSES ? tool : tool.path("function");
                JsonNode properties = function.path("parameters").path("properties");
                properties.forEach(
                        field ->
                                ((ObjectNode) field)
                                        .remove(List.of("description", "minimum", "maximum")));
                if (function.has("description")) {
                    String description = function.path("description").asText();
                    int sentence = description.indexOf('.');
                    if (sentence > 0)
                        ((ObjectNode) function)
                                .put("description", description.substring(0, sentence + 1));
                }
            }
            remaining = allowance - tokens.applyAsInt(body.toString()) - 128;
        }
        if (remaining < 512) {
            // The chat policy still explains how to use the tools. Prefer the actual records
            // over repeating those instructions in every function declaration.
            for (JsonNode tool : tools) {
                ObjectNode function =
                        (ObjectNode) (wire == Wire.RESPONSES ? tool : tool.path("function"));
                function.remove("description");
            }
            remaining = allowance - tokens.applyAsInt(body.toString()) - 128;
        }
        if (remaining < 0) return false;
        int[] sizes = new int[results.size()];
        for (int i = 0; i < results.size(); i++) sizes[i] = encodedCost(results.get(i), tokens);
        int left = results.size();
        // Fit small results first so one large list cannot crowd out the other lookup periods.
        List<Integer> order =
                IntStream.range(0, results.size())
                        .boxed()
                        .sorted(Comparator.comparingInt(i -> sizes[i]))
                        .toList();
        for (int i : order) {
            int share = remaining / left--;
            String result =
                    sizes[i] <= share ? results.get(i) : excerpt(results.get(i), share, tokens);
            if (result.isEmpty() && !results.get(i).isEmpty()) return false;
            slots.get(i).put(wire == Wire.RESPONSES ? "output" : "content", result);
            remaining -= encodedCost(result, tokens);
        }
        return true;
    }

    private static ObjectNode function(
            ArrayNode tools, Wire wire, String name, String description) {
        ObjectNode item = tools.addObject().put("type", "function");
        ObjectNode function = wire == Wire.RESPONSES ? item : item.putObject("function");
        function.put("name", name).put("description", description);
        if (wire == Wire.RESPONSES) function.put("strict", false);
        return function.putObject("parameters");
    }

    // Some Ollama templates require a function on the first turn, even for ordinary conversation.
    private static void addDirectReply(ArrayNode tools) {
        ObjectNode reply = tools.addObject().put("type", "function").putObject("function");
        reply.put("name", DIRECT_REPLY)
                .put(
                        "description",
                        "Continue the conversation without reading records. Use for greetings and general questions.");
        ObjectNode schema = reply.putObject("parameters").put("type", "object");
        schema.putObject("properties");
    }

    private static ObjectNode parameters(LedgerQuery.Section section) {
        ObjectNode schema =
                JSON.createObjectNode().put("type", "object").put("additionalProperties", false);
        ObjectNode fields = schema.putObject("properties");
        // Each tool offers one date selector. A bare date in a reporting month is a month anchor;
        // explicit start/end ranges retain day-level precision.
        switch (section) {
            case INSIGHTS -> fields.putObject("created_between")
                    .put("type", "string")
                    .put(
                            "description",
                            "Only if filtering creation dates: inclusive start/end. Otherwise omit.");
            case RECURRING_BILLS -> fields.putObject("due_between")
                    .put("type", "string")
                    .put(
                            "description",
                            "Project scheduled occurrences over inclusive start/end. Otherwise omit.");
            case ACCOUNTS, HOLDINGS -> {}
            default -> fields.putObject("reporting_period")
                    .put("type", "string")
                    .put(
                            "description",
                            "Calendar month (YYYY-MM or a date in that month), or exact range YYYY-MM-DD/YYYY-MM-DD. Omit for current.");
        }
        LedgerFilters.schema(fields, section);
        fields.putObject("purpose").put("type", "string");
        fields.putObject("subject")
                .put("type", "string")
                .put("description", "Optional named entity. Omit to list all.");
        return schema;
    }

    record Lookup(LedgerQuery query, String purpose) {}

    static Lookup selection(JsonNode value) {
        if (!(value instanceof ObjectNode fields))
            throw new IllegalArgumentException("Invalid lookup");
        String purpose = removePurpose(fields);
        return new Lookup(LedgerQuery.parse(fields), purpose);
    }

    private static String removePurpose(ObjectNode fields) {
        JsonNode text = fields.remove("purpose");
        if (text == null || !text.isTextual()) return null;
        String purpose = text.textValue().strip();
        return purpose.isEmpty() || purpose.length() > 400 ? null : purpose;
    }

    static Lookup query(Call call, ObjectMapper mapper) throws JsonProcessingException {
        JsonNode value =
                call.arguments().isBlank()
                        ? mapper.createObjectNode()
                        : mapper.readTree(call.arguments());
        if (value == null || !value.isObject())
            throw new IllegalArgumentException("Expected tool arguments");
        ObjectNode args = (ObjectNode) value;
        String field =
                switch (call.name()) {
                    case "recurring_bills" -> "due_between";
                    case "insights" -> "created_between";
                    default -> "reporting_period";
                };
        JsonNode when = args.remove(field);
        if (when != null) {
            if (!when.isTextual() || args.has("month") || args.has("period"))
                throw new IllegalArgumentException("Invalid period");
            String period = when.textValue();
            boolean month =
                    "reporting_period".equals(field)
                            && !period.contains("/")
                            && !"current".equals(period)
                            && !"all".equals(period);
            args.put(month ? "month" : "period", period);
        }
        String purpose = removePurpose(args);
        return new Lookup(LedgerQuery.toolCall(call.name(), args, mapper), purpose);
    }

    private static int encodedCost(String text, ToIntFunction<String> tokens) {
        return tokens.applyAsInt(JSON.getNodeFactory().textNode(text).toString());
    }

    private static String excerpt(String result, int limit, ToIntFunction<String> tokens) {
        String notice =
                "[Partial result: remaining records omitted to fit the context. Narrow the lookup if needed.]";
        int remaining = limit - encodedCost(notice, tokens);
        if (remaining < 0) return "";
        StringBuilder out = new StringBuilder();
        for (String line : result.lines().toList()) {
            int cost = encodedCost(line + "\n", tokens);
            if (cost <= remaining) {
                out.append(line).append('\n');
                remaining -= cost;
            }
        }
        return out.append(notice).toString();
    }

    public static Step step(Wire wire, JsonNode response) {
        List<Call> calls = new ArrayList<>();
        List<JsonNode> replay = new ArrayList<>();
        boolean hasText = false;
        if (response.hasNonNull("error")) throw invalid();
        if (wire == Wire.RESPONSES) {
            if (!"completed".equals(response.path("status").asText())) throw invalid();
            for (JsonNode item : response.path("output")) {
                String type = item.path("type").asText();
                if ("function_call".equals(type))
                    calls.add(
                            new Call(
                                    required(item, "call_id"),
                                    required(item, "name"),
                                    item.path("arguments").asText()));
                if ("message".equals(type)) {
                    for (JsonNode part : item.path("content")) {
                        if ("refusal".equals(part.path("type").asText())) throw invalid();
                        if ("output_text".equals(part.path("type").asText()))
                            hasText |= !part.path("text").asText("").isBlank();
                    }
                }
                if (List.of("reasoning", "function_call", "message").contains(type))
                    replay.add(item);
            }
        } else {
            JsonNode message;
            if (wire == Wire.OLLAMA) {
                if (!response.path("done").asBoolean()
                        || "length".equals(response.path("done_reason").asText())) throw invalid();
                message = response.path("message");
            } else {
                JsonNode choice = response.path("choices").path(0);
                if (!List.of("stop", "tool_calls").contains(choice.path("finish_reason").asText()))
                    throw invalid();
                message = choice.path("message");
            }
            if (!"assistant".equals(message.path("role").asText()) || message.hasNonNull("refusal"))
                throw invalid();
            replay.add(message);
            hasText = !message.path("content").asText("").isBlank();
            for (JsonNode tool : message.path("tool_calls")) {
                JsonNode function = tool.path("function");
                JsonNode args = function.path("arguments");
                calls.add(
                        new Call(
                                wire == Wire.OLLAMA
                                        ? Integer.toString(calls.size())
                                        : required(tool, "id"),
                                required(function, "name"),
                                args.isTextual() ? args.textValue() : args.toString()));
            }
        }
        if (calls.isEmpty() && !hasText) throw invalid();
        return new Step(List.copyOf(calls), List.copyOf(replay));
    }

    private static String required(JsonNode node, String field) {
        String text = node.path(field).textValue();
        if (text == null || text.isBlank()) throw invalid();
        return text;
    }

    private static AIProviderException invalid() {
        return new AIProviderException("AI", "Incomplete model tool response");
    }
}
