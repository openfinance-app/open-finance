package org.openfinance.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.stream.Stream;
import org.openfinance.dto.TransactionSearchCriteria;
import org.openfinance.dto.TransactionSplitResponse;
import org.openfinance.dto.TransactionSummaryResponse;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;

/** Selects split amounts without changing the parent transaction or its booked exchange value. */
final class TransactionSummaryAmounts {
    private TransactionSummaryAmounts() {}

    static boolean filtersAllocations(TransactionSearchCriteria criteria) {
        return criteria.getCategoryId() != null
                || Boolean.TRUE.equals(criteria.getNoCategory())
                || (criteria.getTag() != null && !criteria.getTag().isBlank())
                || (criteria.getTags() != null && !criteria.getTags().isBlank());
    }

    static boolean matches(
            Transaction transaction,
            List<TransactionSplitResponse> splits,
            TransactionSearchCriteria criteria,
            Set<Long> categoryIds) {
        return splits.isEmpty()
                ? matchesCategory(transaction.getCategoryId(), criteria, categoryIds)
                        && matchesTags(transaction.getTags(), List.of(), criteria)
                : splits.stream()
                        .anyMatch(split -> matchesSplit(transaction, split, criteria, categoryIds));
    }

    /** Count statements once, even when a statement contributes to several different totals. */
    static final class Totals {
        private BigDecimal income = BigDecimal.ZERO;
        private BigDecimal expenses = BigDecimal.ZERO;
        private BigDecimal transfers = BigDecimal.ZERO;

        void add(
                Transaction transaction,
                List<TransactionSplitResponse> lines,
                TransactionSearchCriteria criteria,
                Set<Long> categoryIds,
                BigDecimal convertedTotal,
                String currency) {
            if (lines.isEmpty()) {
                add(transaction.getType(), transaction.getTransferId() != null, convertedTotal);
                return;
            }
            BigDecimal remaining = convertedTotal;
            boolean mixed =
                    lines.stream()
                            .anyMatch(
                                    line ->
                                            line.getToAccountId() != null
                                                    || line.getDirection() != null
                                                            && line.getDirection()
                                                                    != transaction.getType());
            for (int i = 0; i < lines.size(); i++) {
                TransactionSplitResponse line = lines.get(i);
                BigDecimal value;
                if (!mixed && i == lines.size() - 1) value = remaining;
                else if (currency.equalsIgnoreCase(transaction.getCurrency()))
                    value = line.getAmount();
                else if (line.getToAccountId() != null
                        && currency.equalsIgnoreCase(line.getTransferCurrency())) {
                    // Cancel the other posting at its exact booked amount, even across currencies.
                    value = line.getTransferAmount();
                } else {
                    value =
                            convertedTotal
                                    .multiply(line.getAmount())
                                    .divide(
                                            transaction.getAmount(),
                                            Math.max(18, convertedTotal.scale()),
                                            RoundingMode.HALF_UP);
                }
                remaining = remaining.subtract(value);
                if (matchesSplit(transaction, line, criteria, categoryIds)) {
                    add(direction(transaction, line), line.getToAccountId() != null, value);
                }
            }
        }

        private void add(TransactionType type, boolean transfer, BigDecimal value) {
            if (transfer)
                transfers = transfers.add(type == TransactionType.INCOME ? value : value.negate());
            else if (type == TransactionType.INCOME) income = income.add(value);
            else if (type == TransactionType.EXPENSE) expenses = expenses.add(value);
        }

        TransactionSummaryResponse response(int count, String currency, boolean complete) {
            return new TransactionSummaryResponse(
                    count,
                    currency,
                    complete ? income : null,
                    complete ? expenses : null,
                    complete ? transfers : null,
                    complete ? income.subtract(expenses).add(transfers) : null);
        }
    }

    private static TransactionType direction(Transaction parent, TransactionSplitResponse line) {
        return line.getDirection() == null ? parent.getType() : line.getDirection();
    }

    private static boolean matchesSplit(
            Transaction transaction,
            TransactionSplitResponse split,
            TransactionSearchCriteria criteria,
            Set<Long> categoryIds) {
        boolean transfer = split.getToAccountId() != null;
        if (transfer
                && (Boolean.TRUE.equals(criteria.getExcludeTransfers())
                        || Boolean.TRUE.equals(criteria.getNoCategory()))) return false;
        if (criteria.getType() == TransactionType.TRANSFER && !transfer) return false;
        if (criteria.getType() != null
                && criteria.getType() != TransactionType.TRANSFER
                && criteria.getType() != direction(transaction, split)) return false;
        return matchesCategory(split.getCategoryId(), criteria, categoryIds)
                && matchesTags(transaction.getTags(), split.getTags(), criteria);
    }

    private static boolean matchesCategory(
            Long categoryId, TransactionSearchCriteria criteria, Set<Long> categoryIds) {
        return (criteria.getCategoryId() == null
                        || (categoryId != null && categoryIds.contains(categoryId)))
                && (!Boolean.TRUE.equals(criteria.getNoCategory()) || categoryId == null);
    }

    private static boolean matchesTags(
            String parentTags, List<String> splitTags, TransactionSearchCriteria criteria) {
        List<String> tags =
                Stream.concat(
                                parentTags == null
                                        ? Stream.empty()
                                        : Arrays.stream(parentTags.split(",")),
                                splitTags.stream())
                        .map(String::trim)
                        .filter(tag -> !tag.isEmpty())
                        .toList();
        boolean exact =
                criteria.getTag() == null
                        || criteria.getTag().isBlank()
                        || tags.stream()
                                .anyMatch(tag -> tag.equalsIgnoreCase(criteria.getTag().trim()));
        boolean partial =
                criteria.getTags() == null
                        || criteria.getTags().isBlank()
                        || String.join(",", tags)
                                .toLowerCase(Locale.ROOT)
                                .contains(criteria.getTags().trim().toLowerCase(Locale.ROOT));
        return exact && partial;
    }
}
