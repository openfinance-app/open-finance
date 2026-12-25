package org.openfinance.service;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.BankApi.ReviewCategory;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.dto.MetadataUpdateRequest;
import org.openfinance.dto.PayeeResponse;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.TransactionReview.Confirmation;
import org.openfinance.dto.TransactionReview.Entry;
import org.openfinance.dto.TransactionReview.Reason;
import org.openfinance.dto.TransactionReview.Row;
import org.openfinance.dto.TransactionReview.Split;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.CategoryNotFoundException;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.service.history.ReversibleOperation;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

@Service
@RequiredArgsConstructor
@Transactional
@Slf4j
public class TransactionReviewServiceImpl implements TransactionReviewService {
    private final TransactionService transactions;
    private final TransactionRepository repository;
    private final TransactionSplitRepository splits;
    private final CategoryRepository categories;
    private final TransactionRuleService rules;
    private final PayeeService payees;
    private final AutoCategorizationService history;
    private final AICategorizationService ai;
    private final ImportService imports;
    private final BudgetAlertService budgets;

    @Override
    @Transactional(readOnly = true, propagation = Propagation.NOT_SUPPORTED)
    public Page<Entry> preview(Long owner, Reason reason, Pageable page) {
        Page<Candidate> pageRows =
                transactions
                        .forReview(owner, reason == Reason.UNCATEGORIZED, page)
                        .map(this::candidate);
        if (pageRows.hasContent()) {
            List<Candidate> rows = pageRows.getContent();
            Set<Integer> matched =
                    rules.applyRules(rows.stream().map(Candidate::draft).toList(), owner);
            suggestPayeeDefaults(owner, rows);
            suggestFromHistory(owner, rows, matched);
            suggestRemainingCategories(owner, rows);
        }
        return pageRows.map(Candidate::suggestion);
    }

    /** Rules run on detached drafts. Only missing assignments can reach the confirmation table. */
    private record Candidate(TransactionResponse booked, ImportedTransaction draft) {
        boolean acceptsCategory() {
            return booked.getCategoryId() == null
                    && !Boolean.TRUE.equals(booked.getHasSplits())
                    && booked.getTransferId() == null
                    && booked.getType() != TransactionType.TRANSFER;
        }

        boolean needsCategory() {
            return acceptsCategory()
                    && !draft.isSkippedByRule()
                    && draft.getSourceCategoryId() == null
                    && draft.getCategory() == null;
        }

        String payee() {
            return booked.getPayee() == null ? draft.getPayee() : booked.getPayee();
        }

        Entry suggestion() {
            boolean skipped = draft.isSkippedByRule();
            boolean category = !skipped && acceptsCategory();
            return new Entry(
                    booked,
                    category ? draft.getCategory() : null,
                    category ? draft.getSourceCategoryId() : null,
                    !skipped && booked.getPayee() == null ? draft.getPayee() : null,
                    draft.getValidationErrors());
        }
    }

    private Candidate candidate(TransactionResponse row) {
        ImportedTransaction draft =
                ImportedTransaction.builder()
                        .transactionDate(row.getDate())
                        .amount(signedAmount(row))
                        .currency(row.getCurrency())
                        .payee(row.getPayee())
                        .originalPayee(row.getPayee())
                        .description(row.getDescription())
                        .ledgerDescription(row.getDescription())
                        .memo(row.getNotes())
                        .sourceCategoryId(row.getCategoryId())
                        .category(row.getCategoryName())
                        .build();
        return new Candidate(row, draft);
    }

    private BigDecimal signedAmount(TransactionResponse row) {
        BigDecimal amount = row.getAmount().abs();
        return row.getType() == TransactionType.EXPENSE ? amount.negate() : amount;
    }

    /** A payee's explicit default takes priority over a prediction from earlier purchases. */
    private void suggestPayeeDefaults(Long owner, List<Candidate> rows) {
        List<Candidate> eligible =
                rows.stream()
                        .filter(Candidate::needsCategory)
                        .filter(row -> row.payee() != null)
                        .toList();
        if (eligible.isEmpty()) return;
        Map<String, Long> defaults = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (PayeeResponse payee : payees.getActivePayees(owner)) {
            if (payee.getCategoryId() != null && payee.getName() != null)
                defaults.putIfAbsent(payee.getName(), payee.getCategoryId());
        }
        for (Candidate row : eligible)
            row.draft().setSourceCategoryId(defaults.get(row.payee().trim()));
    }

    private void suggestFromHistory(Long owner, List<Candidate> rows, Set<Integer> matched) {
        List<ImportedTransaction> unmatched = new ArrayList<>();
        for (int i = 0; i < rows.size(); i++) {
            Candidate row = rows.get(i);
            if (!matched.contains(i) && (row.payee() == null || row.needsCategory()))
                unmatched.add(row.draft());
        }
        if (!unmatched.isEmpty()) history.suggestMissingAssignments(unmatched, owner);
    }

    private void suggestRemainingCategories(Long owner, List<Candidate> rows) {
        List<ImportedTransaction> remaining = new ArrayList<>();
        for (Candidate row : rows) {
            if (!row.needsCategory()) continue;
            // Supply the classifier with the original statement text, even when a rule
            // also attempted to change notes, the amount or an already assigned payee.
            ImportedTransaction draft = row.draft();
            draft.setPayee(row.payee());
            draft.setAmount(signedAmount(row.booked()));
            String notes = row.booked().getNotes();
            draft.setMemo(notes == null || notes.isBlank() ? row.booked().getDescription() : notes);
            remaining.add(draft);
        }
        if (remaining.isEmpty()) return;
        try {
            ai.categorizeWithAI(remaining, categories.findByUserId(owner));
        } catch (RuntimeException ex) {
            log.warn(
                    "Transaction review categorization unavailable: {}",
                    ex.getClass().getSimpleName());
            remaining.forEach(row -> row.addValidationError("AI_UNAVAILABLE:"));
        }
    }

    @Override
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.UPDATE,
            userArgument = 0)
    public void confirm(Long owner, Reason reason, Confirmation confirmation) {
        List<Long> ids = confirmation.rows().stream().map(Row::id).toList();
        Map<Long, Transaction> current =
                repository.findForReview(owner, reason == Reason.UNCATEGORIZED, ids).stream()
                        .collect(Collectors.toMap(Transaction::getId, Function.identity()));
        if (current.size() != ids.size()) throw changed();
        for (Row row : confirmation.rows()) {
            Transaction transaction = current.get(row.id());
            if (!transaction.getAccountId().equals(row.accountId())
                    || !transaction
                            .getUpdatedAt()
                            .atZone(ZoneId.systemDefault())
                            .toInstant()
                            .equals(row.updatedAt())) throw changed();
        }
        Map<ReviewCategory, Long> resolved = new HashMap<>();
        Function<ReviewCategory, Long> resolve =
                choice -> resolved.computeIfAbsent(choice, value -> category(owner, value));
        for (Row row : confirmation.rows())
            apply(owner, reason, current.get(row.id()), row, resolve);
    }

    private void apply(
            Long owner,
            Reason reason,
            Transaction transaction,
            Row row,
            Function<ReviewCategory, Long> resolve) {
        boolean split = row.splits() != null && !row.splits().isEmpty();
        if (reason == Reason.UNCATEGORIZED && row.category() == null && !split
                || reason == Reason.MISSING_PAYEE && row.payee() == null
                || row.payee() != null && row.payee().isBlank()
                || row.category() != null && split) {
            throw new IllegalArgumentException("Incomplete review assignment");
        }
        MetadataUpdateRequest.Transaction patch = new MetadataUpdateRequest.Transaction();
        if (row.payee() != null) {
            if (transaction.getPayee() != null) throw changed();
            patch.setPayee(row.payee());
        }
        if (row.category() != null) {
            if (transaction.getCategoryId() != null) throw changed();
            patch.setCategoryId(resolve.apply(row.category()));
        }
        if (split) fillSplits(transaction, row.splits(), resolve);
        transactions.updateMetadata(row.id(), owner, patch);
        if (split) budgets.checkBudgetAlertsAfterTransaction(owner);
    }

    private void fillSplits(
            Transaction transaction,
            List<Split> assignments,
            Function<ReviewCategory, Long> resolve) {
        Map<Long, TransactionSplit> missing =
                splits.findByTransactionIdOrderById(transaction.getId()).stream()
                        .filter(line -> !line.isTransfer() && line.getCategoryId() == null)
                        .collect(Collectors.toMap(TransactionSplit::getId, Function.identity()));
        if (missing.size() != assignments.size()) throw changed();
        for (Split assignment : assignments) {
            TransactionSplit line = missing.remove(assignment.id());
            if (line == null) throw changed();
            line.setCategoryId(resolve.apply(assignment.category()));
        }
        transaction.setUpdatedAt(LocalDateTime.now());
    }

    private Long category(Long owner, ReviewCategory category) {
        if (category.id() != null) {
            if (category.path() != null)
                throw new IllegalArgumentException("Expected a category ID or path");
            return categories
                    .findByIdAndUserId(category.id(), owner)
                    .orElseThrow(() -> CategoryNotFoundException.byIdAndUser(category.id(), owner))
                    .getId();
        }
        if (category.path() == null) throw new IllegalArgumentException("Missing review category");
        for (String part : category.path().split(":", -1)) {
            if (part.isBlank() || part.trim().length() > 100)
                throw new IllegalArgumentException("Invalid category name");
        }
        return imports.resolveOrCreateHierarchicalCategory(category.path(), owner);
    }

    private OptimisticLockingFailureException changed() {
        return new OptimisticLockingFailureException("Transaction review changed");
    }
}
