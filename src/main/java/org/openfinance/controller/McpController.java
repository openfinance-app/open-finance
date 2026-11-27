package org.openfinance.controller;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.DateTimeException;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import lombok.RequiredArgsConstructor;
import org.openfinance.entity.User;
import org.openfinance.service.ai.ConversationLedger;
import org.openfinance.service.ai.FinancialContextBuilder;
import org.openfinance.service.ai.LedgerQuery;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestMethod;
import org.springframework.web.bind.annotation.RestController;

/**
 * Stateless Streamable HTTP MCP server. Each call uses the normal JWT and encryption-session
 * filters.
 */
@RestController
@RequiredArgsConstructor
public class McpController {
    private static final List<String> VERSIONS = List.of("2025-11-25", "2025-06-18", "2025-03-26");

    private final ObjectMapper mapper;
    private final FinancialContextBuilder ledger;

    @Value("${application.cors.allowed-origins:http://localhost:3000}")
    private String allowedOrigins;

    @Value("${application.version}")
    private String applicationVersion;

    @RequestMapping(
            path = "/api/v1/mcp",
            method = {RequestMethod.GET, RequestMethod.DELETE})
    public ResponseEntity<Void> unsupportedTransport(
            @RequestHeader(value = "Origin", required = false) String origin) {
        if (!allowedOrigin(origin)) return ResponseEntity.status(403).build();
        return ResponseEntity.status(405).allow(HttpMethod.POST).build();
    }

    private boolean allowedOrigin(String origin) {
        return origin == null
                || Arrays.stream(allowedOrigins.split(","))
                        .map(String::trim)
                        .anyMatch(origin::equals);
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    public ResponseEntity<JsonNode> malformedJson() {
        return ResponseEntity.badRequest().body(error(null, -32700, "Invalid JSON"));
    }

    @PostMapping(
            path = "/api/v1/mcp",
            consumes = MediaType.APPLICATION_JSON_VALUE,
            produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<JsonNode> handle(
            @RequestBody(required = false) JsonNode rpc,
            @AuthenticationPrincipal User user,
            Locale locale,
            @RequestHeader(value = "MCP-Protocol-Version", required = false) String version,
            @RequestHeader(value = "Origin", required = false) String origin) {
        if (!allowedOrigin(origin)) return ResponseEntity.status(403).build();
        if (version != null && !VERSIONS.contains(version))
            return ResponseEntity.badRequest()
                    .body(error(null, -32600, "Unsupported MCP protocol version"));
        if (rpc == null
                || !rpc.isObject()
                || !"2.0".equals(rpc.path("jsonrpc").textValue())
                || !rpc.path("method").isTextual())
            return ResponseEntity.badRequest()
                    .body(error(null, -32600, "Invalid JSON-RPC request"));
        JsonNode id = rpc.get("id");
        if (id == null) return ResponseEntity.accepted().build();
        if (!id.isTextual() && !id.isIntegralNumber())
            return ResponseEntity.badRequest().body(error(null, -32600, "Invalid request ID"));
        JsonNode params = rpc.path("params");
        if (!params.isMissingNode() && !params.isObject())
            return ResponseEntity.ok(error(id, -32602, "Expected an object for params"));
        try {
            JsonNode result =
                    switch (rpc.get("method").textValue()) {
                        case "initialize" -> initialize(params);
                        case "ping" -> mapper.createObjectNode();
                        case "tools/list" -> listTools();
                        case "tools/call" -> call(params, user.getId(), locale);
                        default -> null;
                    };
            if (result == null) return ResponseEntity.ok(error(id, -32601, "Method not found"));
            return ResponseEntity.ok(envelope(id).set("result", result));
        } catch (IllegalArgumentException ex) {
            return ResponseEntity.ok(error(id, -32602, "Invalid MCP parameters"));
        }
    }

    private ObjectNode initialize(JsonNode params) {
        if (!params.path("protocolVersion").isTextual()
                || !params.path("clientInfo").isObject()
                || !params.path("capabilities").isObject())
            throw new IllegalArgumentException("Invalid initialization");
        String requested = params.path("protocolVersion").textValue();
        ObjectNode result =
                mapper.createObjectNode()
                        .put(
                                "protocolVersion",
                                VERSIONS.contains(requested) ? requested : VERSIONS.getFirst());
        result.putObject("capabilities").putObject("tools");
        result.putObject("serverInfo")
                .put("name", "open-finance")
                .put("version", applicationVersion);
        return result;
    }

    private ObjectNode listTools() {
        ObjectNode result = mapper.createObjectNode();
        ArrayNode tools = result.putArray("tools");
        for (LedgerQuery.Section section : LedgerQuery.Section.values()) {
            if (section == LedgerQuery.Section.NONE) continue;
            ObjectNode tool =
                    tools.addObject()
                            .put("name", section.toolName())
                            .put("description", section.description());
            tool.set("inputSchema", LedgerQuery.argumentSchema(mapper, section));
            tool.putObject("annotations").put("readOnlyHint", true).put("openWorldHint", false);
        }
        return result;
    }

    private ObjectNode call(JsonNode params, Long userId, Locale locale) {
        String name = params.path("name").asText("");
        LedgerQuery.Section section =
                Arrays.stream(LedgerQuery.Section.values())
                        .filter(s -> s != LedgerQuery.Section.NONE && s.toolName().equals(name))
                        .findFirst()
                        .orElseThrow(() -> new IllegalArgumentException("Unknown tool"));
        JsonNode args = params.get("arguments");
        if (args != null && (!args.isObject() || args.has("focus")))
            throw new IllegalArgumentException("Invalid tool arguments");
        LedgerQuery query;
        try {
            query = LedgerQuery.toolCall(section.toolName(), args, mapper);
        } catch (IllegalArgumentException | DateTimeException invalid) {
            return toolResult(
                    "Check this tool’s input schema for supported filters. Use current, YYYY-MM, or an inclusive date range up to one year.",
                    true);
        }
        try {
            ConversationLedger records = ledger.lookup(userId, locale, query, true);
            ObjectNode result = toolResult(records.records(), false);
            ObjectNode structured = result.putObject("structuredContent");
            structured.set("facts", mapper.valueToTree(records.facts()));
            structured.set("entries", mapper.valueToTree(records.entries()));
            if (records.page() != null) structured.set("page", mapper.valueToTree(records.page()));
            return result;
        } catch (RuntimeException unavailable) {
            return toolResult("The requested ledger records could not be read.", true);
        }
    }

    private ObjectNode toolResult(String text, boolean failed) {
        ObjectNode result = mapper.createObjectNode().put("isError", failed);
        result.putArray("content").addObject().put("type", "text").put("text", text);
        return result;
    }

    private ObjectNode envelope(JsonNode id) {
        return mapper.createObjectNode().put("jsonrpc", "2.0").set("id", id);
    }

    private ObjectNode error(JsonNode id, int code, String message) {
        ObjectNode response = envelope(id);
        response.putObject("error").put("code", code).put("message", message);
        return response;
    }
}
