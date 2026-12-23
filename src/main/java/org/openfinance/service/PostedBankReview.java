package org.openfinance.service;

import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.BankApi.Booking;
import org.openfinance.dto.BankApi.PostedChanges;
import org.openfinance.dto.BankApi.PostedReview;
import org.openfinance.dto.BankApi.PostedRow;
import org.openfinance.dto.BankApi.ReviewCategory;
import org.openfinance.dto.BankApi.ReviewSplit;
import org.openfinance.dto.MetadataUpdateRequest;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.dto.TransactionSplitRequest;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.BankSyncException.Code;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.service.history.ReversibleOperation;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/** One undoable ledger edit, independent of the original connection or import session. */
@Component
@RequiredArgsConstructor
public class PostedBankReview {
    private final TransactionRepository repository;
    private final TransactionService transactions;
    private final ImportService imports;

    @Transactional
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.UPDATE,
            userArgument = 0)
    public void save(Long owner, PostedReview review) {
        List<Long> ids = review.rows().stream().map(PostedRow::id).toList();
        Map<Long, Transaction> pending =
                repository
                        .findByUserIdAndIdInAndBankReviewPendingTrueAndIsDeletedFalse(owner, ids)
                        .stream()
                        .collect(Collectors.toMap(Transaction::getId, Function.identity()));
        if (pending.size() != ids.size()) throw new BankSyncException(Code.REVIEW_CHANGED);
        List<Long> confirmed = new ArrayList<>();
        for (PostedRow row : review.rows()) {
            Transaction current = pending.get(row.id());
            if (!current.isBankSynced()
                    || !current.getAccountId().equals(row.accountId())
                    || !current.getUpdatedAt()
                            .atZone(ZoneId.systemDefault())
                            .toInstant()
                            .equals(row.updatedAt())) {
                throw new BankSyncException(Code.REVIEW_CHANGED);
            }
            if (row.changes() != null) edit(owner, current, row.changes());
            if (row.confirm()) confirmed.add(row.id());
        }
        if (!confirmed.isEmpty()) repository.confirmBankSync(owner, confirmed);
    }

    private void edit(Long owner, Transaction current, PostedChanges changes) {
        if (changes.booking() != null) {
            transactions.updateTransaction(
                    current.getId(), owner, booking(owner, current, changes));
            // An allocation-only edit can change the split table without dirtying the parent.
            current.setUpdatedAt(LocalDateTime.now());
            return;
        }
        MetadataUpdateRequest.Transaction patch = new MetadataUpdateRequest.Transaction();
        patch.setPayee(changes.payee());
        patch.setDescription(changes.description());
        patch.setNotes(changes.notes());
        patch.setTags(changes.tags());
        if (changes.category() != null) {
            patch.setCategoryId(category(owner, changes.category()));
        }
        transactions.updateMetadata(current.getId(), owner, patch);
    }

    private TransactionRequest booking(Long owner, Transaction current, PostedChanges changes) {
        // A later ledger edit can link the original bank row to a more complex movement.
        // Never replace those links or recalculate an exchange rate in the quick editor.
        if (current.getTransferId() != null
                || repository.hasMixedSplits(current.getId())
                || current.getLiabilityId() != null
                || current.getAssetId() != null
                || current.getRealEstateId() != null
                || current.getMovementType() != null
                || current.getOriginalCurrency() != null
                || (current.getAccountCurrency() != null
                        && !current.getAccountCurrency().equals(current.getCurrency()))) {
            throw new BankSyncException(Code.REVIEW_LINKED);
        }
        Booking edit = changes.booking();
        int sign = edit.amount().signum();
        if (sign == 0) throw new BankSyncException(Code.INVALID_DATA);
        Long categoryId = current.getCategoryId();
        if (!edit.splits().isEmpty()) categoryId = null;
        else if (changes.category() != null) categoryId = category(owner, changes.category());
        return TransactionRequest.builder()
                .accountId(current.getAccountId())
                .currency(current.getCurrency())
                .type(sign < 0 ? TransactionType.EXPENSE : TransactionType.INCOME)
                .amount(edit.amount().abs())
                .date(edit.date())
                .categoryId(categoryId)
                .payee(changes.payee() != null ? changes.payee() : current.getPayee())
                .description(
                        changes.description() != null
                                ? changes.description()
                                : current.getDescription())
                .notes(changes.notes() != null ? changes.notes() : current.getNotes())
                .tags(changes.tags() != null ? changes.tags() : current.getTags())
                .isReconciled(current.getIsReconciled())
                .paymentMethod(current.getPaymentMethod())
                .splits(edit.splits().stream().map(line -> split(owner, line)).toList())
                .build();
    }

    private TransactionSplitRequest split(Long owner, ReviewSplit line) {
        return TransactionSplitRequest.builder()
                .categoryId(category(owner, line.category()))
                .amount(line.amount())
                .description(line.description())
                .tags(line.tags())
                .build();
    }

    private Long category(Long owner, ReviewCategory category) {
        if (category == null) return null;
        if (category.id() != null) return category.id();
        return imports.resolveOrCreateHierarchicalCategory(category.path(), owner);
    }
}
