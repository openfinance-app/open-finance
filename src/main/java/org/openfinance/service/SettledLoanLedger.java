package org.openfinance.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.LiabilityConversionCandidate.Repayment;
import org.openfinance.dto.LiabilityConversionCandidate.Settlement;
import org.openfinance.entity.Account;
import org.openfinance.entity.LoanComponent;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.util.ReportingClock;
import org.springframework.stereotype.Component;

/** Reconciles a closed Skrooge loan against its original statement and bank transfer legs. */
@Component
@RequiredArgsConstructor
class SettledLoanLedger {
    private final TransactionRepository transactions;
    private final TransactionSplitRepository splits;

    Optional<Settlement> review(Account source, List<Transaction> ledger) {
        if (ledger.isEmpty() || source.getOpeningBalance().signum() > 0) return Optional.empty();
        Map<Long, List<TransactionSplit>> parts =
                splits
                        .findByTransactionIdIn(ledger.stream().map(Transaction::getId).toList())
                        .stream()
                        .collect(Collectors.groupingBy(TransactionSplit::getTransactionId));
        BankTransfers bank = new BankTransfers();
        for (Transaction tx :
                transactions.findByUserIdAndAccountId(source.getUserId(), source.getId())) {
            if (source.getId().equals(tx.getAccountId())) continue;
            if (!validBooking(source, tx) || !bank.add(tx)) return Optional.empty();
        }

        BigDecimal principal = source.getOpeningBalance().negate();
        BigDecimal credit = BigDecimal.ZERO;
        List<Repayment> repayments = new ArrayList<>();
        Set<Long> interestCategories = new HashSet<>();
        for (Transaction tx : ledger) {
            if (!validBooking(source, tx)) return Optional.empty();
            List<TransactionSplit> lines = parts.getOrDefault(tx.getId(), List.of());
            if (tx.getType() == TransactionType.EXPENSE) {
                if (!repayments.isEmpty()
                        || !lines.isEmpty()
                        || tx.getCategoryId() != null
                        || bank.takePair(tx).isEmpty()) return Optional.empty();
                principal = principal.add(tx.getAmount());
            } else if (tx.getCategoryId() != null) {
                // A final refund of interest clears principal without a further bank debit.
                if (tx != ledger.getLast()
                        || !lines.isEmpty()
                        || tx.getTransferId() != null
                        || tx.getToAccountId() != null
                        || !interestCategories.contains(tx.getCategoryId()))
                    return Optional.empty();
                credit = tx.getAmount();
            } else {
                Optional<Repayment> payment = repayment(tx, lines, bank, interestCategories);
                if (payment.isEmpty()) return Optional.empty();
                repayments.add(payment.get());
            }
        }
        if (!bank.remaining.isEmpty()) return Optional.empty();
        return reconcile(principal, credit, repayments, ledger.getLast().getDate());
    }

    private Optional<Settlement> reconcile(
            BigDecimal principal,
            BigDecimal credit,
            List<Repayment> repayments,
            LocalDate paidOffDate) {
        if (principal.signum() <= 0 || repayments.isEmpty()) return Optional.empty();
        BigDecimal retired =
                repayments.stream().map(Repayment::principal).reduce(credit, BigDecimal::add);
        BigDecimal cash =
                repayments.stream().map(Repayment::amount).reduce(BigDecimal.ZERO, BigDecimal::add);
        if (retired.compareTo(principal) != 0 || cash.compareTo(principal) < 0)
            return Optional.empty();
        return Optional.of(
                new Settlement(
                        principal,
                        paidOffDate,
                        cash,
                        cash.subtract(principal),
                        credit,
                        List.copyOf(repayments)));
    }

    private Optional<Repayment> repayment(
            Transaction tx,
            List<TransactionSplit> lines,
            BankTransfers bank,
            Set<Long> interestCategories) {
        if (lines.isEmpty()) {
            return bank.takePair(tx).map(debit -> matchedPayment(tx, debit, BigDecimal.ZERO));
        }
        // The parent records the net principal. Its incoming transfer is the entire cash payment.
        if (tx.getTransferId() != null || tx.getToAccountId() != null) return Optional.empty();
        Transaction debit = null;
        BigDecimal interest = BigDecimal.ZERO;
        for (TransactionSplit line : lines) {
            if (line.getAmount().signum() <= 0 || line.getLoanComponent() != null)
                return Optional.empty();
            if (line.isTransfer()) {
                if (debit != null
                        || line.getCategoryId() != null
                        || line.directionOr(tx.getType()) != TransactionType.INCOME)
                    return Optional.empty();
                debit = bank.remaining.remove(line.getTransferTransactionId());
                if (debit == null
                        || debit.getType() != TransactionType.EXPENSE
                        || !debit.getDate().equals(tx.getDate())
                        || debit.getAmount().compareTo(line.getAmount()) != 0)
                    return Optional.empty();
            } else {
                if (!isInterest(tx, line)) return Optional.empty();
                interestCategories.add(line.getCategoryId());
                interest = interest.add(line.getAmount());
            }
        }
        if (debit == null || debit.getAmount().compareTo(tx.getAmount().add(interest)) != 0)
            return Optional.empty();
        return Optional.of(matchedPayment(tx, debit, interest));
    }

    private boolean isInterest(Transaction tx, TransactionSplit line) {
        return line.getDirection() == TransactionType.EXPENSE
                && line.getCategory() != null
                && tx.getUserId().equals(line.getCategory().getUserId())
                && LiabilityConversionPayments.suggested(line.getCategory())
                        == LoanComponent.INTEREST;
    }

    private Repayment matchedPayment(Transaction tx, Transaction debit, BigDecimal interest) {
        return new Repayment(
                tx.getId(),
                debit.getId(),
                tx.getDate(),
                debit.getAmount(),
                tx.getAmount(),
                interest);
    }

    /**
     * A split references the bank row by ID. Ordinary transfers share a transfer ID. Both consume
     * the same user-scoped set of rows, so no debit can be used twice.
     */
    private static final class BankTransfers {
        private final Map<Long, Transaction> remaining = new HashMap<>();
        private final Map<String, Long> byTransfer = new HashMap<>();

        boolean add(Transaction tx) {
            if (tx.getTransferId() == null
                    || tx.getCategoryId() != null
                    || byTransfer.put(tx.getTransferId(), tx.getId()) != null) return false;
            remaining.put(tx.getId(), tx);
            return true;
        }

        Optional<Transaction> takePair(Transaction tx) {
            return Optional.ofNullable(remaining.remove(byTransfer.get(tx.getTransferId())))
                    .filter(
                            other ->
                                    other.getAccountId().equals(tx.getToAccountId())
                                            && other.getType() != tx.getType()
                                            && other.getDate().equals(tx.getDate())
                                            && other.getAmount().compareTo(tx.getAmount()) == 0);
        }
    }

    private boolean validBooking(Account source, Transaction tx) {
        return tx.getType() != TransactionType.TRANSFER
                && tx.getAmount().signum() > 0
                && !tx.getDate().isBefore(source.getOpeningDate())
                && !tx.getDate().isAfter(ReportingClock.today())
                && source.getCurrency().equals(tx.getCurrency())
                && tx.getBalanceAmount().compareTo(tx.getAmount()) == 0
                && (tx.getOriginalCurrency() == null
                        || source.getCurrency().equals(tx.getOriginalCurrency()))
                && tx.getLiabilityId() == null
                && tx.getTrancheId() == null
                && tx.getAssetId() == null
                && tx.getRealEstateId() == null
                && tx.getInvestmentQuantity() == null
                && tx.getPrincipalAmount() == null
                && tx.getValuationChange() == null
                && tx.getMovementType() == null;
    }
}
