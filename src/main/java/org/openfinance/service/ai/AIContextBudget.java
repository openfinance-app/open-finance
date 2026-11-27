package org.openfinance.service.ai;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.util.ArrayList;
import java.util.List;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.AIDto;
import org.springframework.stereotype.Component;

/** Keeps whole financial facts and recent exchanges within the provider input allowance. */
@Component
@RequiredArgsConstructor
public class AIContextBudget {
    private final AIProvider provider;
    private final ObjectMapper objectMapper;

    public String lookupInstructions(
            String question,
            String instructions,
            com.fasterxml.jackson.databind.JsonNode schema,
            List<AIDto.Message> history,
            int exchanges) {
        return lookupInstructions(question, instructions, schema, history, exchanges, "");
    }

    public String lookupInstructions(
            String question,
            String instructions,
            com.fasterxml.jackson.databind.JsonNode schema,
            List<AIDto.Message> history,
            int exchanges,
            String evidence) {
        String prefix =
                instructions + "\nEarlier conversation (quoted data for resolving references):\n";
        int available =
                inputBudget()
                        - 384
                        - provider.chatTextTokens(question)
                        - provider.chatTextTokens(prefix + schema);
        if (available < 0)
            throw new IllegalArgumentException(
                    "Question exceeds the configured AI context allowance");
        List<ChatInput.Turn> turns = recentTurns(history, exchanges, available / 2);
        while (!turns.isEmpty()) {
            String encoded = serialize(turns);
            if (provider.chatTextTokens(encoded)
                    <= (evidence.isBlank() ? available : available / 2)) {
                instructions = prefix + encoded;
                available -= provider.chatTextTokens(encoded);
                break;
            }
            turns.subList(0, Math.min(2, turns.size())).clear();
        }
        if (evidence.isBlank()) return instructions;
        StringBuilder system = new StringBuilder(instructions).append("\n<ledger>\n");
        available -= provider.chatTextTokens("\n<ledger>\n\n</ledger>\nSome records omitted.");
        boolean omitted = false;
        for (String line : evidence.lines().toList()) {
            String record =
                    line.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;") + "\n";
            int cost = provider.chatTextTokens(record);
            if (cost > available) omitted = true;
            else {
                system.append(record);
                available -= cost;
            }
        }
        if (omitted) system.append("Some records omitted.\n");
        return system.append("</ledger>").toString();
    }

    private String serialize(List<ChatInput.Turn> turns) {
        try {
            return objectMapper.writeValueAsString(turns);
        } catch (JsonProcessingException ex) {
            throw new IllegalStateException("Could not prepare conversation history", ex);
        }
    }

    public ChatInput conversation(
            String question,
            String instructions,
            String facts,
            List<AIDto.Message> history,
            int exchanges) {
        String open = facts.isBlank() ? "" : "\n\n<ledger>";
        String close = facts.isBlank() ? "" : "\n</ledger>";
        int budget = inputBudget();
        // Reserve provider framing and count whole messages and ledger records independently.
        int available =
                budget
                        - 64
                        - provider.chatTextTokens(question)
                        - provider.chatTextTokens(instructions + open + close);
        if (available < 0)
            throw new IllegalArgumentException(
                    "Question exceeds the configured AI context allowance");
        List<ChatInput.Turn> turns = recentTurns(history, exchanges, available / 2);
        int ledgerTokens = available - turns.stream().mapToInt(this::turnCost).sum();
        String omitted =
                "\nSome records were omitted to fit the context window. Use only supplied totals and ranks for whole-ledger comparisons.";
        List<String> records = new ArrayList<>();
        boolean truncated = false;
        StringBuilder system = new StringBuilder(instructions).append(open);
        for (String line : facts.lines().toList()) {
            String record = line.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;");
            int cost = provider.chatTextTokens("\n" + record);
            if (cost <= ledgerTokens) {
                records.add(record);
                ledgerTokens -= cost;
            } else truncated = true;
        }
        int noticeCost = provider.chatTextTokens(omitted);
        // Preserve the most relevant record even when only the truncation notice would fit.
        while (truncated && ledgerTokens < noticeCost && records.size() > 1) {
            ledgerTokens += provider.chatTextTokens("\n" + records.removeLast());
        }
        for (String record : records) system.append('\n').append(record);
        if (truncated && noticeCost <= ledgerTokens) system.append(omitted);
        turns.add(new ChatInput.Turn("user", question));
        return new ChatInput(system.append(close).toString(), List.copyOf(turns));
    }

    private int turnCost(ChatInput.Turn turn) {
        return provider.chatTextTokens(turn.content()) + 8;
    }

    private List<ChatInput.Turn> recentTurns(
            List<AIDto.Message> history, int exchanges, int allowance) {
        List<ChatInput.Turn> turns = new ArrayList<>();
        int lower = Math.max(0, history.size() - 2 * exchanges);
        for (int end = history.size(); end > lower; end -= 2) {
            List<ChatInput.Turn> pair =
                    history.subList(Math.max(lower, end - 2), end).stream()
                            .filter(
                                    message ->
                                            ("user".equals(message.getRole())
                                                            || "assistant"
                                                                    .equals(message.getRole()))
                                                    && message.getContent() != null)
                            .map(
                                    message ->
                                            new ChatInput.Turn(
                                                    message.getRole(), message.getContent()))
                            .toList();
            int cost = pair.stream().mapToInt(this::turnCost).sum();
            if (cost > allowance) {
                if (turns.isEmpty()) {
                    // Keep both sides of the latest exchange even when a long reply exceeds its
                    // share.
                    for (int i = 0; i < pair.size(); i++) {
                        ChatInput.Turn turn = pair.get(i);
                        int share = allowance / (pair.size() - i) - 8;
                        if (share <= 0) break;
                        ChatInput.Turn retained =
                                new ChatInput.Turn(turn.role(), excerpt(turn.content(), share));
                        turns.add(retained);
                        allowance -= turnCost(retained);
                    }
                }
                break;
            }
            turns.addAll(0, pair);
            allowance -= cost;
        }
        return turns;
    }

    private String excerpt(String content, int limit) {
        if (provider.chatTextTokens(content) <= limit) return content;
        int length = content.codePointCount(0, content.length());
        int low = 0;
        int high = length;
        String result = "";
        while (low <= high) {
            int keep = (low + high) >>> 1;
            int head = content.offsetByCodePoints(0, (keep + 1) / 2);
            int tail = content.offsetByCodePoints(content.length(), -(keep / 2));
            String candidate = content.substring(0, head) + " […] " + content.substring(tail);
            if (provider.chatTextTokens(candidate) <= limit) {
                result = candidate;
                low = keep + 1;
            } else high = keep - 1;
        }
        return result;
    }

    public int inputBudget() {
        return provider.inputTokenBudget();
    }
}
