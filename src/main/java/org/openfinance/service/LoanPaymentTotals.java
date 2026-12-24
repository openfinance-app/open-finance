package org.openfinance.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.entity.Liability;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.util.LoanMovementClassification;
import org.springframework.stereotype.Component;

/** Actual posted loan charges, including charge allocations within repayments. */
@Component
@RequiredArgsConstructor
public class LoanPaymentTotals {
    private final TransactionSplitRepository splits;
    private final CategoryRepository categories;
    private final ExchangeRateService rates;

    public record Paid(
            BigDecimal interest, BigDecimal insurance, BigDecimal fees, BigDecimal other) {
        public BigDecimal total() {
            return interest.add(insurance).add(fees).add(other);
        }
    }

    public record Summary(Paid charges, int count, BigDecimal amount) {}

    public Summary summary(Liability loan, List<Transaction> transactions) {
        Map<Long, List<TransactionSplit>> allocations = splitAllocations(transactions);
        Paid charges = calculate(loan, transactions, allocations);
        int count = 0;
        BigDecimal total = BigDecimal.ZERO;
        for (Transaction tx : transactions) {
            if (Boolean.TRUE.equals(tx.getIsDeleted())) continue;
            if (LoanMovementClassification.isSourceAccount(loan, tx)) {
                BigDecimal payment = bankPayment(loan, tx, allocations);
                if (payment.signum() == 0) continue;
                total = total.add(payment);
            } else {
                total = total.add(amount(loan, tx, tx.getAmount()));
            }
            count++;
        }
        return new Summary(charges, count, total);
    }

    public Paid calculate(Liability loan, List<Transaction> transactions) {
        return calculate(loan, transactions, splitAllocations(transactions));
    }

    public Map<Long, Paid> byTransaction(Liability loan, List<Transaction> transactions) {
        Map<Long, List<TransactionSplit>> allocations = splitAllocations(transactions);
        return transactions.stream()
                .collect(
                        Collectors.toMap(
                                Transaction::getId,
                                tx -> calculate(loan, List.of(tx), allocations)));
    }

    private Paid calculate(
            Liability loan,
            List<Transaction> transactions,
            Map<Long, List<TransactionSplit>> byTransaction) {
        Map<String, BigDecimal> paid = new HashMap<>();
        for (Transaction transaction : transactions) {
            if (Boolean.TRUE.equals(transaction.getIsDeleted())) continue;
            if (LoanMovementClassification.isSettledImport(loan)
                    && LoanMovementClassification.isSourceAccount(loan, transaction)) {
                if (transaction.getType() == TransactionType.INCOME) {
                    // A closing credit retires principal without any cash, reversing interest.
                    BigDecimal cash = bankPayment(loan, transaction, byTransaction);
                    paid.merge(
                            "INTEREST",
                            cash.subtract(transaction.getBalanceAmount()),
                            BigDecimal::add);
                }
                continue;
            }
            if (transaction.getTransferId() != null
                    || transaction.getType() != TransactionType.EXPENSE) continue;
            MovementType type = transaction.getMovementType();
            if (type == MovementType.INTEREST
                    || type == MovementType.INSURANCE
                    || type == MovementType.FEE) {
                paid.merge(
                        type.name(),
                        amount(loan, transaction, transaction.getAmount()),
                        BigDecimal::add);
            } else if (type == MovementType.REPAYMENT) {
                allocateRepayment(
                        loan,
                        transaction,
                        byTransaction.getOrDefault(transaction.getId(), List.of()),
                        paid);
            }
        }
        return new Paid(
                paid.getOrDefault("INTEREST", BigDecimal.ZERO),
                paid.getOrDefault("INSURANCE", BigDecimal.ZERO),
                paid.getOrDefault("FEE", BigDecimal.ZERO),
                paid.getOrDefault("OTHER", BigDecimal.ZERO));
    }

    /** The transfer split records the actual bank debit. A simple transfer has no splits. */
    private BigDecimal bankPayment(
            Liability loan, Transaction tx, Map<Long, List<TransactionSplit>> allocations) {
        List<TransactionSplit> parts = allocations.getOrDefault(tx.getId(), List.of());
        if (LoanMovementClassification.classify(loan, tx, !parts.isEmpty())
                != MovementType.REPAYMENT) return BigDecimal.ZERO;
        return parts.stream()
                .filter(TransactionSplit::isTransfer)
                .map(TransactionSplit::getAmount)
                .findFirst()
                .orElse(tx.getBalanceAmount());
    }

    private Map<Long, List<TransactionSplit>> splitAllocations(List<Transaction> transactions) {
        if (transactions.isEmpty()) return Map.of();
        return splits
                .findByTransactionIdIn(transactions.stream().map(Transaction::getId).toList())
                .stream()
                .collect(Collectors.groupingBy(TransactionSplit::getTransactionId));
    }

    private void allocateRepayment(
            Liability loan,
            Transaction transaction,
            List<TransactionSplit> allocations,
            Map<String, BigDecimal> paid) {
        List<TransactionSplit> charges =
                allocations.stream()
                        .filter(
                                split ->
                                        split.getCategoryId() != null
                                                || split.getLoanComponent() != null)
                        .filter(split -> !"PRINCIPAL".equals(chargeBucket(split)))
                        .filter(split -> split.getAmount().signum() > 0)
                        .toList();
        BigDecimal splitTotal =
                charges.stream()
                        .map(TransactionSplit::getAmount)
                        .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal chargeTotal =
                transaction.getPrincipalAmount() == null
                        ? amount(loan, transaction, splitTotal)
                        : amount(loan, transaction, transaction.getAmount())
                                .subtract(transaction.getPrincipalAmount())
                                .max(BigDecimal.ZERO);
        if (charges.isEmpty()) {
            paid.merge("OTHER", chargeTotal, BigDecimal::add);
            return;
        }
        BigDecimal remaining = chargeTotal;
        for (int i = 0; i < charges.size(); i++) {
            TransactionSplit split = charges.get(i);
            BigDecimal value =
                    i == charges.size() - 1
                            ? remaining
                            : chargeTotal
                                    .multiply(split.getAmount())
                                    .divide(splitTotal, 18, RoundingMode.HALF_UP);
            remaining = remaining.subtract(value);
            paid.merge(chargeBucket(split), value, BigDecimal::add);
        }
    }

    private String chargeBucket(TransactionSplit split) {
        if (split.getLoanComponent() != null) return split.getLoanComponent().name();
        if (split.getCategoryId() == null) return "OTHER";
        String key =
                categories
                        .findById(split.getCategoryId())
                        .map(category -> category.getNameKey() == null ? "" : category.getNameKey())
                        .orElse("");
        return switch (key) {
            case "category.loan.repayment" -> "PRINCIPAL";
            case "category.interest.expense" -> "INTEREST";
            case "category.insurance" -> "INSURANCE";
            case "category.bank.fees" -> "FEE";
            default -> "OTHER";
        };
    }

    public BigDecimal amount(Liability loan, Transaction transaction, BigDecimal amount) {
        if (loan.getCurrency().equalsIgnoreCase(transaction.getCurrency())) return amount;
        if (loan.getCurrency().equalsIgnoreCase(transaction.getOriginalCurrency())
                && transaction.getOriginalAmount() != null
                && transaction.getConversionRate() != null) {
            // Use the recorded conversion, including its rounding, to preserve the posted total.
            return amount.compareTo(transaction.getAmount()) == 0
                    ? transaction.getOriginalAmount()
                    : transaction
                            .getOriginalAmount()
                            .multiply(amount)
                            .divide(transaction.getAmount(), 18, RoundingMode.HALF_UP);
        }
        return rates.convert(
                amount, transaction.getCurrency(), loan.getCurrency(), transaction.getDate());
    }
}
