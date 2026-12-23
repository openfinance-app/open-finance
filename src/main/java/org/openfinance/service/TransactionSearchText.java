package org.openfinance.service;

import java.util.List;
import java.util.function.Predicate;
import org.openfinance.dto.TransactionSplitResponse;
import org.openfinance.entity.Transaction;
import org.openfinance.util.RegexSearchUtil;

/** Searches decrypted parent and split text without returning duplicate parent transactions. */
final class TransactionSearchText {
    private TransactionSearchText() {}

    static boolean matches(
            Transaction transaction,
            List<TransactionSplitResponse> splits,
            Predicate<String> matches) {
        return matches.test(transaction.getDescription())
                || matches.test(transaction.getNotes())
                || matches.test(transaction.getPayee())
                || matches.test(transaction.getTags())
                || splits.stream()
                        .anyMatch(
                                split ->
                                        matches.test(split.getDescription())
                                                || split.getTags().stream().anyMatch(matches));
    }

    static boolean matchesTags(
            Transaction transaction, List<TransactionSplitResponse> splits, List<String> tags) {
        if (tags == null || tags.isEmpty()) return true;
        return tags.stream()
                .anyMatch(
                        tag ->
                                RegexSearchUtil.matches(transaction.getTags(), tag, false)
                                        || splits.stream()
                                                .flatMap(split -> split.getTags().stream())
                                                .anyMatch(
                                                        splitTag ->
                                                                RegexSearchUtil.matches(
                                                                        splitTag, tag, false)));
    }
}
