package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.util.Arrays;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.openfinance.dto.AmountCurrencyMode;
import org.openfinance.service.ai.LedgerQuery.Section;

/** Tool-specific arguments shared by the native, structured-selection and MCP transports. */
enum LedgerFilters {
    RECORD(
            "recordId",
            "integer",
            "Specific transaction ID. Use period all for any date.",
            1,
            Long.MAX_VALUE,
            Section.TRANSACTIONS),
    PAGE("page", "integer", "Zero-based result page", 0, 1000000, Section.TRANSACTIONS),
    SIZE("size", "integer", "Rows per page", 1, 100, Section.TRANSACTIONS),
    ACCOUNT(
            "accountId",
            "integer",
            "Account ID",
            1,
            Long.MAX_VALUE,
            Section.TRANSACTIONS,
            Section.SPENDING,
            Section.FINANCIAL_HISTORY),
    CATEGORY("categoryId", "integer", "Category ID", 1, Long.MAX_VALUE, Section.TRANSACTIONS),
    PROPERTY("realEstateId", "integer", "Property ID", 1, Long.MAX_VALUE, Section.TRANSACTIONS),
    ASSET("assetId", "integer", "Asset ID", 1, Long.MAX_VALUE, Section.TRANSACTIONS),
    DEBT("liabilityId", "integer", "Liability ID", 1, Long.MAX_VALUE, Section.TRANSACTIONS),
    IMPORT(
            "importSessionId",
            "integer",
            "Import session ID",
            1,
            Long.MAX_VALUE,
            Section.TRANSACTIONS),
    TYPE(
            "type",
            "string",
            "income, expense, transfer (or all for recurring schedules)",
            Section.TRANSACTIONS,
            Section.RECURRING_BILLS),
    STATUS(
            "status",
            "string",
            "active, closed or all for accounts; active, dismissed or all for insights",
            Section.ACCOUNTS,
            Section.INSIGHTS),
    PAYEE("payee", "string", "Partial merchant name", Section.TRANSACTIONS),
    TAG("tag", "string", "Transaction tag", Section.TRANSACTIONS),
    RECONCILED("isReconciled", "boolean", "Reconciliation status", Section.TRANSACTIONS),
    UNCATEGORIZED(
            "noCategory",
            "boolean",
            "Only uncategorized transactions when true",
            Section.TRANSACTIONS),
    NO_PAYEE(
            "noPayee",
            "boolean",
            "Only transactions without payees when true",
            Section.TRANSACTIONS),
    CHILDREN("includeSubcategories", "boolean", "Include child categories", Section.TRANSACTIONS),
    EXCLUDE_TRANSFERS(
            "excludeTransfers", "boolean", "Exclude internal transfers", Section.TRANSACTIONS),
    AMOUNT_MIN("amountMin", "string", "Minimum decimal amount", Section.TRANSACTIONS),
    AMOUNT_MAX("amountMax", "string", "Maximum decimal amount", Section.TRANSACTIONS),
    AMOUNT_EXACT("amountExact", "string", "Exact decimal amount", Section.TRANSACTIONS),
    AMOUNT_MODE("amountCurrencyMode", "string", "BASE or NATIVE", Section.TRANSACTIONS);

    final String key;
    final String type;
    final String description;
    final long min, max;
    final List<Section> sections;

    LedgerFilters(String key, String type, String description, Section... sections) {
        this(key, type, description, 0, 0, sections);
    }

    LedgerFilters(
            String key, String type, String description, long min, long max, Section... sections) {
        this.key = key;
        this.type = type;
        this.description = description;
        this.min = min;
        this.max = max;
        this.sections = List.of(sections);
    }

    static void schema(ObjectNode fields, Section section) {
        for (LedgerFilters filter : values()) {
            if (!filter.sections.contains(section)) continue;
            ObjectNode field =
                    fields.putObject(filter.key)
                            .put("type", filter.type)
                            .put("description", filter.description);
            if (filter.type.equals("integer"))
                field.put("minimum", filter.min).put("maximum", filter.max);
            List<String> choices = filter.choices(section);
            if (!choices.isEmpty()) choices.forEach(field.putArray("enum")::add);
        }
    }

    private List<String> choices(Section section) {
        return switch (this) {
            case TYPE -> section == Section.RECURRING_BILLS
                    ? List.of("income", "expense", "transfer", "all")
                    : List.of("income", "expense", "transfer");
            case STATUS -> section == Section.ACCOUNTS
                    ? List.of("active", "closed", "all")
                    : List.of("active", "dismissed", "all");
            case AMOUNT_MODE -> Arrays.stream(AmountCurrencyMode.values()).map(Enum::name).toList();
            default -> List.of();
        };
    }

    static Map<String, String> extract(ObjectNode args, Section section) {
        Map<String, String> result = new LinkedHashMap<>();
        for (LedgerFilters filter : values()) {
            JsonNode value = args.remove(filter.key);
            if (value == null) continue;
            if (!filter.sections.contains(section))
                throw new IllegalArgumentException("Unsupported filter");
            String text = value.asText();
            boolean valid =
                    switch (filter.type) {
                        case "integer" -> value.isIntegralNumber()
                                && value.canConvertToLong()
                                && value.longValue() >= filter.min
                                && value.longValue() <= filter.max;
                        case "boolean" -> value.isBoolean();
                        default -> value.isTextual() && !text.isBlank() && text.length() <= 250;
                    };
            if (!valid) throw new IllegalArgumentException("Invalid " + filter.key);
            List<String> choices = filter.choices(section);
            if (!choices.isEmpty())
                text =
                        choices.stream()
                                .filter(value.asText()::equalsIgnoreCase)
                                .findFirst()
                                .orElseThrow(() -> new IllegalArgumentException("Invalid choice"));
            if (filter == AMOUNT_EXACT || filter == AMOUNT_MIN || filter == AMOUNT_MAX) {
                if (!text.matches("[+-]?[0-9]{1,26}(\\.[0-9]{1,18})?"))
                    throw new IllegalArgumentException("Invalid decimal amount");
                text = new BigDecimal(text).toPlainString();
            }
            result.put(filter.key, text);
        }
        return Map.copyOf(result);
    }
}
