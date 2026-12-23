package org.openfinance.service;

import java.util.List;
import java.util.Map;
import java.util.function.BiFunction;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.dto.TransactionSplitRequest;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.InvalidTransactionException;

/**
 * Match an imported transfer line to the actual paired statement without creating another posting.
 */
record SkroogeSplitImport(int parentIndex, int lineIndex, List<TransactionSplitRequest> lines) {
    static Long sourceTarget(ImportedTransaction row, ImportedTransaction.SplitEntry part) {
        if (!part.isTransferLine()) return null;
        if (!row.isTransfer()
                || row.getTransferGroupKey() == null
                || !row.getTransferGroupKey().startsWith("skrooge:transfer-group:")
                || row.getToAccountSourceId() == null
                || row.getToAccountSourceId() <= 0
                || row.getSourceAccountId() == null
                || row.getSourceAccountId() <= 0
                || row.getToAccountSourceId().equals(row.getSourceAccountId())
                || part.getSourceCategoryId() != null
                || (part.getCategory() != null && !part.getCategory().isBlank())) {
            throw invalid();
        }
        // This is a source identifier for validation. Only the resolved, owned posting is linked.
        return row.getToAccountSourceId();
    }

    static void validate(
            ImportedTransaction row,
            String currency,
            TransactionSplitService service,
            boolean skrooge) {
        if (row.isTransfer() && !skrooge) throw invalid();
        var amount = row.getAmount().abs();
        List<TransactionSplitRequest> parts =
                row.getSplits().stream()
                        .map(
                                line ->
                                        TransactionSplitRequest.builder()
                                                .direction(line.getDirection())
                                                .amount(
                                                        line.getAmount() == null
                                                                ? null
                                                                : line.getAmount().abs())
                                                .toAccountId(sourceTarget(row, line))
                                                .build())
                        .toList();
        if (row.isTransfer()
                && parts.stream().filter(s -> s.getToAccountId() != null).count() != 1) {
            throw invalid();
        }
        var type = row.getAmount().signum() < 0 ? TransactionType.EXPENSE : TransactionType.INCOME;
        service.validateSplits(amount, type, service.reconcileForImport(amount, currency, parts));
    }

    static SkroogeSplitImport prepare(
            List<ImportedTransaction> source,
            List<Transaction> rows,
            BiFunction<Transaction, ImportedTransaction, List<TransactionSplitRequest>> convert) {
        int idx = source.getFirst().isSplitTransaction() ? 0 : 1;
        if (!source.get(idx).isSplitTransaction()) return null;
        Transaction parent = rows.get(idx);
        Transaction other = rows.get(1 - idx);
        if (source.get(1 - idx).isSplitTransaction()
                || !source.get(idx).isTransfer()
                || !source.get(1 - idx).isTransfer()
                || !parent.getAccountId().equals(other.getToAccountId())
                || !other.getAccountId().equals(parent.getToAccountId())
                || parent.getAccountId().equals(other.getAccountId())
                || !parent.getUserId().equals(other.getUserId())
                || !parent.getDate().equals(other.getDate())
                || other.getAmount().signum() <= 0
                || parent.getAmount().signum() <= 0) throw invalid();
        var parts = convert.apply(parent, source.get(idx));
        int principal = -1;
        for (int i = 0; i < parts.size(); i++) {
            var line = parts.get(i);
            if (line.getToAccountId() == null) continue;
            var direction = line.getDirection() == null ? parent.getType() : line.getDirection();
            if (principal != -1
                    || direction == other.getType()
                    || parent.getCurrency().equalsIgnoreCase(other.getCurrency())
                            && line.getAmount().compareTo(other.getAmount()) != 0) throw invalid();
            principal = i;
            line.setToAccountId(other.getAccountId());
        }
        if (principal < 0) throw invalid();
        parent.setTransferId(null);
        parent.setToAccountId(null);
        return new SkroogeSplitImport(idx, principal, parts);
    }

    void attach(List<Transaction> saved, TransactionSplitService service) {
        Transaction parent = saved.get(parentIndex);
        service.saveSplits(
                parent.getId(), lines, parent, Map.of(lineIndex, saved.get(1 - parentIndex)));
    }

    private static InvalidTransactionException invalid() {
        return new InvalidTransactionException(
                "The transfer split must match a single posting in the other account");
    }
}
