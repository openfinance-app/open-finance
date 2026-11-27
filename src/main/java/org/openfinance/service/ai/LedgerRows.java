package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.JsonNodeFactory;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigDecimal;
import java.util.List;
import org.openfinance.entity.Liability;
import org.openfinance.util.ReportingClock;

/**
 * Explicit projections of financial records. Monetary values retain their exact decimal
 * representation.
 */
final class LedgerRows {
    private LedgerRows() {}

    // A context window retains or drops a whole line. Keep both payments and their timing together.
    static ObjectNode monthlyDebtPayment(Liability loan, BigDecimal currentPayment) {
        String minimum = loan.getMinimumPayment();
        BigDecimal contractual =
                minimum == null || minimum.isBlank() ? null : new BigDecimal(minimum);
        ObjectNode payment =
                row(
                        "monthlyDebtPayment",
                        "liabilityId",
                        loan.getId(),
                        "name",
                        loan.getName(),
                        "asOf",
                        ReportingClock.today(),
                        "currency",
                        loan.getCurrency(),
                        "currentMonthlyIncludingInsurance",
                        currentPayment,
                        "contractualMinimumMonthlyExcludingInsurance",
                        contractual != null && contractual.signum() > 0 ? contractual : null,
                        "principalRepaymentStart",
                        loan.getAmortizationStartDate());
        if (currentPayment == null) payment.putNull("currentMonthlyIncludingInsurance");
        return payment;
    }

    static ObjectNode row(String kind, Object... fields) {
        ObjectNode row = JsonNodeFactory.instance.objectNode().put("record", kind);
        for (int i = 0; i < fields.length; i += 2) {
            String key = (String) fields[i];
            Object value = fields[i + 1];
            if (value instanceof BigDecimal amount) row.put(key, amount.toPlainString());
            else if (value instanceof Long number) row.put(key, number);
            else if (value instanceof Integer number) row.put(key, number);
            else if (value instanceof Boolean flag) row.put(key, flag);
            else if (value instanceof JsonNode node) row.set(key, node);
            else if (value != null) row.put(key, value.toString());
        }
        return row;
    }

    static ConversationLedger records(String summary, List<JsonNode> rows) {
        StringBuilder text = new StringBuilder(summary);
        for (JsonNode row : rows) text.append('\n').append(row);
        return new ConversationLedger(text.toString(), List.of(), List.copyOf(rows));
    }

    static void append(StringBuilder context, JsonNode row) {
        context.append("[ENTRY] ").append(row).append('\n');
    }
}
