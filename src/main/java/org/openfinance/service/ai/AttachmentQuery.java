package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.List;
import java.util.Locale;
import org.openfinance.entity.EntityType;

record AttachmentQuery(
        EntityType entityType, long entityId, Long attachmentId, int page, int offset) {
    static final String NAME = "read_attachments";
    static final String DESCRIPTION =
            "List files on one relevant record, then supply attachmentId to read a selected receipt, image, invoice, statement or document. First find the entity ID in transactions, accounts, holdings, property_portfolio or recurring_bills. Omit attachmentId to list files.";
    static final List<String> KEYS =
            List.of("entityType", "entityId", "attachmentId", "page", "offset");
    private static final List<EntityType> TYPES =
            List.of(
                    EntityType.TRANSACTION,
                    EntityType.ACCOUNT,
                    EntityType.ASSET,
                    EntityType.LIABILITY,
                    EntityType.REAL_ESTATE,
                    EntityType.RECURRING_TRANSACTION);

    static void schema(ObjectNode schema) {
        schema.put("type", "object").put("additionalProperties", false);
        ObjectNode fields = schema.putObject("properties");
        ArrayNode types = fields.putObject("entityType").put("type", "string").putArray("enum");
        TYPES.forEach(type -> types.add(type.name()));
        fields.putObject("entityId").put("type", "integer").put("minimum", 1);
        fields.putObject("attachmentId").put("type", "integer").put("minimum", 1);
        fields.putObject("page")
                .put("type", "integer")
                .put("minimum", 1)
                .put("description", "One-based file list or PDF page.");
        fields.putObject("offset")
                .put("type", "integer")
                .put("minimum", 0)
                .put("description", "Use nextOffset to continue reading a long text.");
        schema.putArray("required").add("entityType").add("entityId");
    }

    static AttachmentQuery parse(JsonNode args) {
        if (args == null || !args.isObject()) throw invalid();
        args.fieldNames()
                .forEachRemaining(
                        key -> {
                            if (!KEYS.contains(key)) throw invalid();
                        });
        EntityType type =
                EntityType.valueOf(args.path("entityType").asText("").toUpperCase(Locale.ROOT));
        if (!TYPES.contains(type)) throw invalid();
        long entity = EditTransactionTool.positiveId(args.path("entityId"));
        Long attachment =
                args.has("attachmentId")
                        ? EditTransactionTool.positiveId(args.get("attachmentId"))
                        : null;
        int offset = number(args, "offset", 0, 10_485_760);
        if (attachment == null && offset != 0) throw invalid();
        return new AttachmentQuery(
                type, entity, attachment, number(args, "page", 1, 100000), offset);
    }

    private static int number(JsonNode args, String key, int min, int max) {
        JsonNode node = args.get(key);
        if (node == null) return min;
        if (!node.isIntegralNumber()
                || !node.canConvertToInt()
                || node.intValue() < min
                || node.intValue() > max) throw invalid();
        return node.intValue();
    }

    private static IllegalArgumentException invalid() {
        return new IllegalArgumentException("Invalid attachment lookup");
    }
}
