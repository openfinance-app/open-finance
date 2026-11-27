package org.openfinance.service.ai;

import com.fasterxml.jackson.annotation.JsonInclude;
import java.math.BigDecimal;
import org.openfinance.util.MoneyPrecision;

/** A dated monetary fact, optionally qualified by the account, asset or liability type. */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record FinancialFact(
        String id,
        String label,
        String amount,
        String currency,
        String period,
        String entity,
        String type,
        String baseAmount,
        String baseCurrency,
        String rankLabel) {
    static String decimalAmount(BigDecimal value, String currency) {
        int scale = Math.min(MoneyPrecision.scale(currency), 8);
        return value.setScale(Math.max(scale, value.stripTrailingZeros().scale())).toPlainString();
    }

    public FinancialFact(
            String id,
            String label,
            String amount,
            String currency,
            String period,
            String entity,
            String type) {
        this(id, label, amount, currency, period, entity, type, null, null, null);
    }

    public FinancialFact(
            String id, String label, String amount, String currency, String period, String entity) {
        this(id, label, amount, currency, period, entity, null);
    }
}
