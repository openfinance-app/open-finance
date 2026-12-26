package org.openfinance.service;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.MetadataUpdateRequest;
import org.openfinance.dto.TransactionEdit;
import org.openfinance.dto.TransactionEdit.Change;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.entity.Category;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.PaymentMethod;
import org.openfinance.entity.PendingTransactionEdit;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.ResourceNotFoundException;
import org.openfinance.exception.TransactionEditException;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.PendingTransactionEditRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.service.ai.EditTransactionTool;
import org.openfinance.service.history.ReversibleOperation;
import org.openfinance.service.history.SerializedFinancialWrite;
import org.springframework.aot.hint.annotation.RegisterReflectionForBinding;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.context.MessageSource;
import org.springframework.dao.OptimisticLockingFailureException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
@Transactional
@RequiredArgsConstructor
@RegisterReflectionForBinding(TransactionEditServiceImpl.Draft.class)
public class TransactionEditServiceImpl implements TransactionEditService {
    private final PendingTransactionEditRepository edits;
    private final TransactionRepository transactions;
    private final TransactionSplitRepository splits;
    private final CategoryRepository categories;
    private final TransactionService postings;
    private final MessageSource messages;
    private final ObjectMapper mapper;

    record Draft(
            String version, String originalCategory, String categoryName, List<Change> changes) {}

    private record Candidate(TransactionEdit.Preview preview, Draft draft, Long existingId) {}

    @Override
    @Transactional(readOnly = true)
    public TransactionEdit.Preview preview(Long owner, EditTransactionTool request, Locale locale) {
        return prepare(owner, request, locale).preview();
    }

    @Override
    @SerializedFinancialWrite(userArgument = 0)
    @CacheEvict(value = "dashboardSummary", key = "#p0")
    public TransactionEdit propose(
            Long owner,
            EditTransactionTool request,
            Locale locale,
            TransactionEdit.Preview accepted) {
        Candidate candidate = prepare(owner, request, locale);
        if (!candidate.preview().equals(accepted))
            throw new TransactionEditException(
                    "The transaction changed. Ask for a new comparison.");
        Long id = candidate.existingId();
        if (id == null) {
            id =
                    edits.save(
                                    PendingTransactionEdit.builder()
                                            .userId(owner)
                                            .transactionId(accepted.transactionId())
                                            .categoryId(accepted.categoryId())
                                            .changes(encode(candidate.draft()))
                                            .build())
                            .getId();
        }
        return new TransactionEdit(id, accepted.transactionId(), false, accepted.changes());
    }

    private Candidate prepare(Long owner, EditTransactionTool request, Locale locale) {
        Transaction transaction =
                transactions
                        .findByIdAndUserId(request.transactionId(), owner)
                        .orElseThrow(
                                () -> new TransactionEditException("Transaction unavailable."));
        Map<String, String> fields = request.fields();
        Category category = resolveCategory(owner, fields, locale);
        List<Change> changes = changes(transaction, fields, category, locale);
        if (changes.isEmpty()) throw new TransactionEditException("No values would change.");
        if (!supported(transaction, changes))
            throw new TransactionEditException(
                    "Use the individual transaction editor for this linked, converted, transfer or split posting.");
        boolean recategorize =
                changes.stream().anyMatch(change -> change.field().equals("category"));
        if (!recategorize) category = null;
        Draft draft =
                new Draft(
                        version(transaction),
                        recategorize ? categoryName(transaction.getCategory(), owner) : null,
                        category == null ? null : category.getName(),
                        changes);
        Long categoryId = category == null ? null : category.getId();
        PendingTransactionEdit existing =
                edits.findByUserIdAndTransactionId(owner, transaction.getId()).orElse(null);
        if (existing != null
                && (!Objects.equals(existing.getCategoryId(), categoryId)
                        || !decode(existing).equals(draft)))
            throw new TransactionEditException(
                    "This transaction already has another pending edit. Review it in Transactions first.");
        TransactionEdit.Preview preview =
                new TransactionEdit.Preview(
                        transaction.getId(),
                        transaction.getDescription() == null
                                        || transaction.getDescription().isBlank()
                                ? transaction.getPayee()
                                : transaction.getDescription(),
                        transaction.getDate(),
                        current(transaction, "amount"),
                        transaction.getCurrency(),
                        categoryId,
                        draft.version(),
                        changes);
        return new Candidate(preview, draft, existing == null ? null : existing.getId());
    }

    private Category resolveCategory(Long owner, Map<String, String> fields, Locale locale) {
        String id = fields.get("categoryId");
        if (id != null)
            return categories
                    .findByIdAndUserId(Long.valueOf(id), owner)
                    .orElseThrow(() -> new TransactionEditException("Category unavailable."));
        String name = fields.get("category");
        if (name == null || name.isBlank()) return null;
        List<Category> matches =
                categories.findByUserId(owner).stream()
                        .filter(
                                c ->
                                        name.equalsIgnoreCase(c.getName())
                                                || name.equalsIgnoreCase(label(c, locale)))
                        .toList();
        if (matches.size() != 1)
            throw new TransactionEditException(
                    "Use an existing, unambiguous category name or its ID.");
        return matches.getFirst();
    }

    private String label(Category category, Locale locale) {
        return category.getNameKey() == null
                ? category.getName()
                : messages.getMessage(category.getNameKey(), null, category.getName(), locale);
    }

    private List<Change> changes(
            Transaction t, Map<String, String> fields, Category category, Locale locale) {
        List<Change> result = new ArrayList<>();
        for (String key : EditTransactionTool.keys()) {
            if (!fields.containsKey(key)) continue;
            if (key.equals("category") || key.equals("categoryId")) {
                if (!Objects.equals(
                        t.getCategoryId(), category == null ? null : category.getId())) {
                    String before =
                            t.getCategoryId() == null
                                    ? ""
                                    : categories
                                            .findByIdAndUserId(t.getCategoryId(), t.getUserId())
                                            .map(c -> label(c, locale))
                                            .orElse("");
                    result.add(
                            new Change(
                                    "category",
                                    before,
                                    category == null ? "" : label(category, locale)));
                }
            } else {
                String before = current(t, key);
                if (!fields.get(key).equals(before))
                    result.add(new Change(key, before, fields.get(key)));
            }
        }
        return List.copyOf(result);
    }

    private String current(Transaction t, String key) {
        Object value =
                switch (key) {
                    case "description" -> t.getDescription();
                    case "notes" -> t.getNotes();
                    case "payee" -> t.getPayee();
                    case "tags" -> t.getTags();
                    case "date" -> t.getDate();
                    case "paymentMethod" -> t.getPaymentMethod();
                    case "isReconciled" -> t.getIsReconciled();
                    case "amount" -> t.getAmount().stripTrailingZeros().toPlainString();
                    default -> throw new IllegalArgumentException("Invalid edit field");
                };
        return Objects.toString(value, "");
    }

    private boolean supported(Transaction t, List<Change> changes) {
        boolean booking =
                changes.stream()
                        .anyMatch(c -> c.field().equals("date") || c.field().equals("amount"));
        boolean category = changes.stream().anyMatch(c -> c.field().equals("category"));
        if (!booking && !category) return true;
        if (t.getTransferId() != null
                || t.getType() == TransactionType.TRANSFER
                || !splits.findByTransactionIdOrderById(t.getId()).isEmpty()
                || splits.findOwningSplit(t.getId(), t.getUserId()).isPresent()) return false;
        return !booking
                || (t.getLiabilityId() == null
                        && t.getRealEstateId() == null
                        && t.getAssetId() == null
                        && t.getMovementType() == null
                        && t.getInvestmentQuantity() == null
                        && t.getOriginalCurrency() == null
                        && (t.getAccountCurrency() == null
                                || t.getAccountCurrency().equals(t.getCurrency())));
    }

    private String version(Transaction t) {
        return Objects.toString(t.getUpdatedAt(), "");
    }

    private String categoryName(Category category, Long owner) {
        return category != null && owner.equals(category.getUserId()) ? category.getName() : null;
    }

    private boolean stale(PendingTransactionEdit edit, Transaction transaction, Draft draft) {
        if (!draft.version().equals(version(transaction))) return true;
        // A category can be renamed or removed without touching the posting's timestamp.
        for (Change change : draft.changes()) {
            if (change.field().equals("category")) {
                if (!Objects.equals(
                                draft.originalCategory(),
                                categoryName(transaction.getCategory(), edit.getUserId()))
                        || !Objects.equals(
                                draft.categoryName(),
                                categoryName(edit.getCategory(), edit.getUserId()))) return true;
            } else if (!change.before().equals(current(transaction, change.field()))) return true;
        }
        return false;
    }

    @Override
    @Transactional(readOnly = true)
    public List<TransactionEdit> pending(Long owner) {
        return edits.pending(owner).stream()
                .map(
                        edit -> {
                            Draft draft = decode(edit);
                            return new TransactionEdit(
                                    edit.getId(),
                                    edit.getTransactionId(),
                                    stale(edit, edit.getTransaction(), draft),
                                    draft.changes());
                        })
                .toList();
    }

    @Override
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.UPDATE,
            userArgument = 0)
    public void approve(Long owner, List<Long> editIds) {
        // One transaction and undo entry for the selection, including any balance updates.
        for (Long editId : editIds) approveOne(owner, editId);
    }

    private void approveOne(Long owner, Long editId) {
        PendingTransactionEdit edit = owned(owner, editId);
        Transaction transaction =
                transactions
                        .findByIdAndUserId(edit.getTransactionId(), owner)
                        .orElseThrow(() -> new ResourceNotFoundException(editId));
        Draft draft = decode(edit);
        if (stale(edit, transaction, draft) || !supported(transaction, draft.changes()))
            throw new OptimisticLockingFailureException(
                    "Transaction changed since the edit was suggested");
        Map<String, String> fields =
                draft.changes().stream().collect(Collectors.toMap(Change::field, Change::after));
        if (fields.containsKey("date") || fields.containsKey("amount"))
            updateBooking(transaction, fields, edit.getCategoryId());
        else
            postings.updateMetadata(
                    transaction.getId(), owner, metadata(fields, edit.getCategoryId()));
        edits.delete(edit);
    }

    private MetadataUpdateRequest.Transaction metadata(
            Map<String, String> fields, Long categoryId) {
        MetadataUpdateRequest.Transaction patch = new MetadataUpdateRequest.Transaction();
        patch.setDescription(fields.get("description"));
        patch.setNotes(fields.get("notes"));
        patch.setPayee(fields.get("payee"));
        patch.setTags(fields.get("tags"));
        if (fields.containsKey("category")) patch.setCategoryId(categoryId);
        if (fields.containsKey("isReconciled"))
            patch.setIsReconciled(Boolean.valueOf(fields.get("isReconciled")));
        if (fields.containsKey("paymentMethod")) {
            String method = fields.get("paymentMethod");
            patch.setPaymentMethod(method.isEmpty() ? null : PaymentMethod.valueOf(method));
        }
        return patch;
    }

    /**
     * Only uncomplicated postings can use the replace endpoint, which otherwise clears links and
     * splits.
     */
    private void updateBooking(Transaction t, Map<String, String> fields, Long categoryId) {
        MetadataUpdateRequest.Transaction patch = metadata(fields, categoryId);
        TransactionRequest request =
                TransactionRequest.builder()
                        .accountId(t.getAccountId())
                        .type(t.getType())
                        .currency(t.getCurrency())
                        .amount(
                                fields.containsKey("amount")
                                        ? new BigDecimal(fields.get("amount"))
                                        : t.getAmount())
                        .date(
                                fields.containsKey("date")
                                        ? LocalDate.parse(fields.get("date"))
                                        : t.getDate())
                        .description(fields.getOrDefault("description", t.getDescription()))
                        .payee(fields.getOrDefault("payee", t.getPayee()))
                        .notes(fields.getOrDefault("notes", t.getNotes()))
                        .tags(fields.getOrDefault("tags", t.getTags()))
                        .categoryId(patch.isCategoryIdPresent() ? categoryId : t.getCategoryId())
                        .isReconciled(
                                patch.getIsReconciled() == null
                                        ? t.getIsReconciled()
                                        : patch.getIsReconciled())
                        .paymentMethod(
                                patch.isPaymentMethodPresent()
                                        ? patch.getPaymentMethod()
                                        : t.getPaymentMethod())
                        .build();
        postings.updateTransaction(t.getId(), t.getUserId(), request);
        // The full transaction mapper ignores nulls. Use an explicit unlink when requested.
        if (patch.isPaymentMethodPresent() && patch.getPaymentMethod() == null)
            t.setPaymentMethod(null);
    }

    @Override
    @SerializedFinancialWrite(userArgument = 0)
    @CacheEvict(value = "dashboardSummary", key = "#p0")
    public void discard(Long owner, List<Long> editIds) {
        for (Long editId : editIds) edits.delete(owned(owner, editId));
    }

    private PendingTransactionEdit owned(Long owner, Long editId) {
        return edits.findByIdAndUserId(editId, owner)
                .orElseThrow(() -> new ResourceNotFoundException(editId));
    }

    private String encode(Draft draft) {
        try {
            return mapper.writeValueAsString(draft);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot save transaction edit", e);
        }
    }

    private Draft decode(PendingTransactionEdit edit) {
        try {
            return mapper.readValue(edit.getChanges(), Draft.class);
        } catch (JsonProcessingException e) {
            throw new IllegalStateException("Cannot read transaction edit", e);
        }
    }
}
