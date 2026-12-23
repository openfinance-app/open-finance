package org.openfinance.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.function.BiFunction;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.repository.TransactionSplitRepository;

/** Income and spending for reports. Account balances always use the statement itself instead. */
public final class CashFlowLines {
    private CashFlowLines() {}

    public record Line(
            Transaction parent, TransactionType type, Long categoryId, BigDecimal amount) {}

    public static boolean eligible(Transaction t) {
        return !Boolean.TRUE.equals(t.getIsDeleted())
                && t.isCashMovement()
                && t.getTransferId() == null
                && (t.getType() == TransactionType.EXPENSE
                        || t.getType() == TransactionType.INCOME);
    }

    public static Map<Long, List<TransactionSplit>> load(
            List<Transaction> transactions, TransactionSplitRepository repository) {
        Map<Long, List<TransactionSplit>> result = new HashMap<>();
        List<Long> ids =
                transactions.stream()
                        .filter(CashFlowLines::eligible)
                        .map(Transaction::getId)
                        .filter(Objects::nonNull)
                        .distinct()
                        .toList();
        for (int start = 0; start < ids.size(); start += 500) {
            for (TransactionSplit split :
                    repository.findByTransactionIdIn(
                            ids.subList(start, Math.min(start + 500, ids.size())))) {
                result.computeIfAbsent(split.getTransactionId(), ignored -> new ArrayList<>())
                        .add(split);
            }
        }
        return result;
    }

    public static List<Line> of(
            List<Transaction> transactions,
            TransactionSplitRepository repository,
            BiFunction<Transaction, BigDecimal, BigDecimal> convert) {
        Map<Long, List<TransactionSplit>> allocations = load(transactions, repository);
        List<Line> result = new ArrayList<>();
        for (Transaction t : transactions) {
            if (eligible(t))
                result.addAll(allocate(t, allocations.getOrDefault(t.getId(), List.of()), convert));
        }
        return result;
    }

    public static boolean mixed(Transaction t, List<TransactionSplit> parts) {
        return parts.stream()
                .anyMatch(s -> s.isTransfer() || s.directionOr(t.getType()) != t.getType());
    }

    public static List<Line> allocate(
            Transaction t,
            List<TransactionSplit> parts,
            BiFunction<Transaction, BigDecimal, BigDecimal> convert) {
        if (parts.isEmpty())
            return List.of(
                    new Line(t, t.getType(), t.getCategoryId(), convert.apply(t, t.getAmount())));
        if (mixed(t, parts)) {
            // The net statement can be smaller than any one line, or have the opposite sign.
            // Convert actual external amounts independently. Internal legs never enter cash flow.
            return parts.stream()
                    .filter(s -> !s.isTransfer())
                    .map(
                            s ->
                                    new Line(
                                            t,
                                            s.directionOr(t.getType()),
                                            s.getCategoryId(),
                                            convert.apply(t, s.getAmount())))
                    .toList();
        }
        // Preserve the booked total of ordinary splits including its last rounding unit.
        BigDecimal total = convert.apply(t, t.getAmount());
        BigDecimal remaining = total;
        List<Line> result = new ArrayList<>();
        for (int i = 0; i < parts.size(); i++) {
            TransactionSplit split = parts.get(i);
            BigDecimal amount =
                    i == parts.size() - 1
                            ? remaining
                            : total.multiply(split.getAmount())
                                    .divide(
                                            t.getAmount(),
                                            Math.max(total.scale(), 18),
                                            RoundingMode.HALF_UP);
            remaining = remaining.subtract(amount);
            result.add(new Line(t, t.getType(), split.getCategoryId(), amount));
        }
        return result;
    }

    public static BigDecimal total(List<Line> lines, TransactionType type) {
        return lines.stream()
                .filter(line -> line.type() == type)
                .map(Line::amount)
                .reduce(BigDecimal.ZERO, BigDecimal::add);
    }
}
