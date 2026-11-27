package org.openfinance.service.ai;

import com.fasterxml.jackson.databind.JsonNode;
import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.List;
import java.util.regex.Pattern;
import org.openfinance.dto.AIDto;

/** Reference records and display metadata. The provider authors the entire answer. */
public record ConversationLedger(
        String records, List<FinancialFact> facts, List<JsonNode> entries, PageInfo page) {
    public record PageInfo(
            int number, int size, long totalElements, int totalPages, Integer nextPage) {}

    public ConversationLedger(String records, List<FinancialFact> facts, List<JsonNode> entries) {
        this(records, facts, entries, null);
    }

    public ConversationLedger(String records, List<FinancialFact> facts) {
        this(records, facts, List.of());
    }

    /** Give each source a turn before a large result can fill the model's context window. */
    static List<String> interleave(List<List<String>> groups) {
        List<String> lines = new ArrayList<>();
        int longest = groups.stream().mapToInt(List::size).max().orElse(0);
        for (int i = 0; i < longest; i++)
            for (List<String> group : groups) if (i < group.size()) lines.add(group.get(i));
        return lines;
    }

    private static final Pattern MONEY =
            Pattern.compile("(?<![\\p{L}\\d.,])([+-]?\\d+(?:\\.\\d+)?)\\s+([A-Z]{3,10})\\b");

    public AIDto.Message reply(String answer, String suppliedContext) {
        List<AIDto.Valuation> valuations = new ArrayList<>();
        java.util.regex.Matcher amounts = MONEY.matcher(answer);
        while (amounts.find()) {
            String amount = amounts.group(1);
            String currency = amounts.group(2);
            for (FinancialFact fact : facts) {
                if (fact.baseAmount() != null
                        && !currency.equals(fact.baseCurrency())
                        && currency.equals(fact.currency())
                        && new BigDecimal(amount).compareTo(new BigDecimal(fact.amount())) == 0
                        && suppliedContext.contains(
                                fact.amount()
                                        + " "
                                        + currency
                                        + " = "
                                        + fact.baseAmount()
                                        + " "
                                        + fact.baseCurrency())) {
                    valuations.add(
                            new AIDto.Valuation(
                                    amount, currency, fact.baseAmount(), fact.baseCurrency()));
                    break;
                }
            }
        }
        return AIDto.Message.builder().content(answer).valuations(valuations).build();
    }
}
