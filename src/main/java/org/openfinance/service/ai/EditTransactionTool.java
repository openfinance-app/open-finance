package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.openfinance.entity.PaymentMethod;

/** A proposed change from the built-in assistant. Never registered with the MCP server. */
public record EditTransactionTool(long transactionId, Map<String, String> fields) {
    public static final String NAME = "edit_transaction";
    public static final String DESCRIPTION =
            "Ask permission in chat to submit changes to one existing transaction for review. Only for explicit edits. Use the ID from transactions. Omit unchanged fields. Empty text clears a field. Amount and date require a simple, unsplit income or expense. Only the user can apply the change in Transactions.";

    private static final Map<String, Integer> TEXT =
            Map.of("description", 255, "payee", 100, "notes", 1000, "tags", 500, "category", 100);

    public static void schema(ObjectNode schema) {
        schema.put("type", "object").put("additionalProperties", false);
        ObjectNode fields = schema.putObject("properties");
        fields.putObject("transactionId").put("type", "integer").put("minimum", 1);
        for (String name : keys()) {
            if (TEXT.containsKey(name))
                fields.putObject(name).put("type", "string").put("maxLength", TEXT.get(name));
        }
        fields.withObjectProperty("tags").put("description", "All tags, comma-separated.");
        fields.withObjectProperty("category")
                .put(
                        "description",
                        "Exact existing category name, or empty to clear. Omit if using categoryId.");
        fields.putObject("categoryId").put("type", "integer").put("minimum", 1);
        fields.putObject("isReconciled").put("type", "boolean");
        fields.putObject("amount")
                .put("type", "string")
                .put(
                        "description",
                        "Positive decimal in the transaction's currency. Keep its income/expense direction.");
        fields.putObject("date").put("type", "string").put("description", "YYYY-MM-DD");
        ArrayNode methods =
                fields.putObject("paymentMethod").put("type", "string").putArray("enum").add("");
        for (PaymentMethod method : PaymentMethod.values()) methods.add(method.name());
        schema.putArray("required").add("transactionId");
    }

    public static List<String> keys() {
        return List.of(
                "transactionId",
                "description",
                "payee",
                "notes",
                "tags",
                "category",
                "categoryId",
                "isReconciled",
                "amount",
                "date",
                "paymentMethod");
    }

    public static EditTransactionTool parse(JsonNode args) {
        if (args == null
                || !args.isObject()
                || args.size() < 2
                || (args.has("category") && args.has("categoryId"))) throw invalid();
        long id = positiveId(args.path("transactionId"));
        Map<String, String> values = new LinkedHashMap<>();
        args.fields()
                .forEachRemaining(
                        entry -> {
                            String name = entry.getKey();
                            if (!name.equals("transactionId"))
                                values.put(name, validated(name, entry.getValue()));
                        });
        return new EditTransactionTool(id, Map.copyOf(values));
    }

    static long positiveId(JsonNode node) {
        if (!node.isIntegralNumber() || !node.canConvertToLong() || node.longValue() <= 0)
            throw invalid();
        return node.longValue();
    }

    private static String validated(String key, JsonNode value) {
        if ("categoryId".equals(key)) return Long.toString(positiveId(value));
        if ("isReconciled".equals(key) && value.isBoolean()) return value.asText();
        if (!value.isTextual()) throw invalid();
        String text = value.textValue();
        if (text.indexOf('\0') >= 0) throw invalid();
        if (TEXT.containsKey(key)) {
            if (text.length() > TEXT.get(key)) throw invalid();
            return text.strip();
        }
        return switch (key) {
            case "paymentMethod" -> text.isEmpty() ? "" : PaymentMethod.valueOf(text).name();
            case "date" -> {
                if (!text.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}") || text.startsWith("0000"))
                    throw invalid();
                yield LocalDate.parse(text).toString();
            }
            case "amount" -> {
                if (!text.matches("[0-9]{1,26}(\\.[0-9]{1,18})?")
                        || new BigDecimal(text).signum() <= 0) throw invalid();
                yield new BigDecimal(text).stripTrailingZeros().toPlainString();
            }
            default -> throw invalid();
        };
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid transaction edit");
    }
}
