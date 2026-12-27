package org.openfinance.service;

import java.math.BigDecimal;
import java.time.Instant;
import java.time.ZoneId;
import java.util.Objects;
import java.util.UUID;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.TransferConversionRequest;
import org.openfinance.entity.Account;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.AccountNotFoundException;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.exception.TransactionNotFoundException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.service.history.ReversibleOperation;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Caching;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Reclassify the booked statement in place and post exactly one new entry. */
@Service
@Transactional
@RequiredArgsConstructor
public class TransferConversionServiceImpl implements TransferConversionService {
    private final TransactionRepository transactions;
    private final AccountRepository accounts;
    private final TransactionSplitRepository splits;
    private final TransactionService postings;
    private final BudgetAlertService budgets;
    private final OperationHistoryService history;

    @Override
    @Caching(
            evict = {
                @CacheEvict(
                        value = {"dashboardSummary", "accountSummaries", "netWorthSummary"},
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation",
                            "assetAllocation",
                            "borrowingCapacity"
                        },
                        allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public TransactionResponse convertToTransfer(
            Long transactionId, Long userId, TransferConversionRequest request) {
        Transaction original =
                transactions
                        .findByIdAndUserId(transactionId, userId)
                        .orElseThrow(
                                () ->
                                        TransactionNotFoundException.byIdAndUser(
                                                transactionId, userId));
        requireSingleEntry(original, request.updatedAt());
        if (original.getAccountId().equals(request.otherAccountId())) {
            throw InvalidTransactionException.sameTransferAccounts(original.getAccountId());
        }
        account(original.getAccountId(), userId);
        Account other = account(request.otherAccountId(), userId);
        if (!other.getCurrency().equalsIgnoreCase(request.otherCurrency())) {
            throw new OptimisticLockingFailureException("The other account's currency changed");
        }
        if (request.changes() != null) applyEdits(original, request.changes());
        BigDecimal amount = otherAmount(original, other, request.otherAmount());
        original.setCategoryId(null);
        original.setTransferId(UUID.randomUUID().toString());
        original.setToAccountId(other.getId());
        postings.postTransferEntry(other, counterpart(original, other, amount));
        transactions.save(original);
        postings.invalidateSnapshotsFor(userId, original.getDate());
        budgets.checkBudgetAlertsAfterTransaction(userId);
        history.record(
                userId,
                EntityType.TRANSACTION,
                transactionId,
                original.getDescription(),
                OperationType.UPDATE,
                (Object) null,
                null);
        return postings.getTransactionById(transactionId, userId);
    }

    private void requireSingleEntry(Transaction original, Instant updatedAt) {
        if (original.getTransferId() != null
                || original.getToAccountId() != null
                || original.getType() == TransactionType.TRANSFER
                || original.getLiabilityId() != null
                || original.getTrancheId() != null
                || original.getRealEstateId() != null
                || original.getAssetId() != null
                || original.getInvestmentQuantity() != null
                || original.getMovementType() != null
                || original.getPrincipalAmount() != null
                || !splits.findByTransactionIdOrderById(original.getId()).isEmpty()
                || splits.findOwningSplit(original.getId(), original.getUserId()).isPresent()) {
            throw InvalidTransactionException.transferConversionUnavailable();
        }
        Instant current =
                original.getUpdatedAt() == null
                        ? null
                        : original.getUpdatedAt().atZone(ZoneId.systemDefault()).toInstant();
        if (!Objects.equals(current, updatedAt)) {
            throw new OptimisticLockingFailureException("Transaction changed before conversion");
        }
    }

    /** A simultaneous correction uses the ordinary editor, inside the same history action. */
    private void applyEdits(Transaction original, TransactionRequest changes) {
        if (!original.getAccountId().equals(changes.getAccountId())
                || !original.getCurrency().equalsIgnoreCase(changes.getCurrency())
                || changes.getType() != original.getType()
                || changes.getToAccountId() != null
                || changes.getCategoryId() != null
                || changes.getLiabilityId() != null
                || changes.getTrancheId() != null
                || changes.getRealEstateId() != null
                || changes.getAssetId() != null
                || changes.getMovementType() != null
                || changes.getInvestment() != null
                || changes.getPrincipalAmount() != null
                || changes.getValuationChange() != null
                || (changes.getSplits() != null && !changes.getSplits().isEmpty())) {
            throw InvalidTransactionException.transferConversionUnavailable();
        }
        changes.setIsReconciled(original.getIsReconciled());
        postings.updateTransaction(original.getId(), original.getUserId(), changes);
    }

    private Account account(Long id, Long userId) {
        Account account =
                accounts.findByIdAndUserId(id, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(id, userId));
        account.requireEditableLedger();
        return account;
    }

    private BigDecimal otherAmount(Transaction original, Account other, BigDecimal entered) {
        BigDecimal recorded = null;
        if (other.getCurrency().equalsIgnoreCase(original.getCurrency())) {
            recorded = original.getAmount();
        } else if (other.getCurrency().equalsIgnoreCase(original.getOriginalCurrency())) {
            recorded = original.getOriginalAmount();
        }
        if (recorded != null && entered != null && recorded.compareTo(entered) != 0) {
            throw InvalidTransactionException.splitExchangeAmount();
        }
        BigDecimal amount = recorded != null ? recorded : entered;
        if (amount == null || amount.signum() <= 0) {
            throw InvalidTransactionException.splitExchangeAmount();
        }
        return amount;
    }

    private Transaction counterpart(Transaction original, Account other, BigDecimal amount) {
        boolean outgoing = original.getType() == TransactionType.EXPENSE;
        Transaction counterpart =
                Transaction.builder()
                        .userId(original.getUserId())
                        .accountId(other.getId())
                        .toAccountId(original.getAccountId())
                        .transferId(original.getTransferId())
                        .type(outgoing ? TransactionType.INCOME : TransactionType.EXPENSE)
                        .amount(amount)
                        .currency(other.getCurrency())
                        .date(original.getDate())
                        .description(original.getDescription())
                        .notes(original.getNotes())
                        .tags(original.getTags())
                        .payee(original.getPayee())
                        .payeeId(original.getPayeeId())
                        .paymentMethod(original.getPaymentMethod())
                        .build();
        if (outgoing) TransactionService.retainTransferSourceAmount(counterpart, original);
        else if (original.getOriginalAmount() == null) {
            TransactionService.retainTransferSourceAmount(original, counterpart);
        }
        return counterpart;
    }
}
