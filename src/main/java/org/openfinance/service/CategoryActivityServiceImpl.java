package org.openfinance.service;

import java.math.BigDecimal;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.entity.Category;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Transactional(readOnly = true)
public class CategoryActivityServiceImpl implements CategoryActivityService {
    private final TransactionRepository transactions;
    private final TransactionSplitRepository splits;
    private final ExchangeRateService exchangeRates;

    @Override
    public Map<Long, Activity> summarize(Long userId, List<Category> categories, String currency) {
        Map<Long, Category> owned =
                categories.stream()
                        .filter(category -> userId.equals(category.getUserId()))
                        .collect(Collectors.toMap(Category::getId, category -> category));
        List<Transaction> eligible =
                transactions.findByUserId(userId).stream().filter(CashFlowLines::eligible).toList();
        Map<Long, List<TransactionSplit>> allocations = CashFlowLines.load(eligible, splits);
        Map<Long, Totals> totals = new HashMap<>();
        for (Transaction transaction : eligible) {
            List<TransactionSplit> lines = allocations.getOrDefault(transaction.getId(), List.of());
            if (!contributes(owned, transaction, lines)) continue;
            for (var line :
                    CashFlowLines.allocate(
                            transaction,
                            lines,
                            (t, amount) ->
                                    t.getCurrency().equalsIgnoreCase(currency)
                                            ? amount
                                            : exchangeRates.convert(
                                                    amount,
                                                    t.getCurrency(),
                                                    currency,
                                                    t.getDate()))) {
                add(totals, owned, transaction, line.type(), line.categoryId(), line.amount());
            }
        }
        Map<Long, Activity> result = new HashMap<>();
        totals.forEach(
                (id, value) ->
                        result.put(
                                id,
                                new Activity(
                                        value.income,
                                        value.expenses,
                                        value.ids.size(),
                                        value.directIncome,
                                        value.directExpenses,
                                        value.directIds.size())));
        return result;
    }

    private boolean contributes(
            Map<Long, Category> owned, Transaction transaction, List<TransactionSplit> lines) {
        return lines.isEmpty()
                ? owned.containsKey(transaction.getCategoryId())
                : lines.stream().anyMatch(split -> owned.containsKey(split.getCategoryId()));
    }

    private void add(
            Map<Long, Totals> totals,
            Map<Long, Category> owned,
            Transaction transaction,
            TransactionType type,
            Long categoryId,
            BigDecimal amount) {
        Set<Long> visited = new HashSet<>();
        boolean direct = true;
        while (categoryId != null && owned.containsKey(categoryId) && visited.add(categoryId)) {
            Totals value = totals.computeIfAbsent(categoryId, ignored -> new Totals());
            value.ids.add(transaction.getId());
            if (direct) {
                value.directIds.add(transaction.getId());
                if (type == TransactionType.INCOME)
                    value.directIncome = value.directIncome.add(amount);
                else value.directExpenses = value.directExpenses.add(amount);
            }
            if (type == TransactionType.INCOME) value.income = value.income.add(amount);
            else value.expenses = value.expenses.add(amount);
            categoryId = owned.get(categoryId).getParentId();
            direct = false;
        }
    }

    private static final class Totals {
        private BigDecimal income = BigDecimal.ZERO;
        private BigDecimal expenses = BigDecimal.ZERO;
        private final Set<Long> ids = new HashSet<>();
        private BigDecimal directIncome = BigDecimal.ZERO;
        private BigDecimal directExpenses = BigDecimal.ZERO;
        private final Set<Long> directIds = new HashSet<>();
    }
}
