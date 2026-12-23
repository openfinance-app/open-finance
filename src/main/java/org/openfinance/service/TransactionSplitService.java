package org.openfinance.service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.TransactionSplitRequest;
import org.openfinance.dto.TransactionSplitResponse;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.util.MoneyAllocation;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.util.CollectionUtils;

/**
 * Service responsible for managing transaction split lines.
 *
 * <p>Splits allow a single transaction to be categorized across multiple categories, each with its
 * own amount. This service handles:
 *
 * <ul>
 *   <li>Validating that split amounts sum to the parent transaction total
 *   <li>Persisting (create / replace) split lines with encrypted descriptions
 *   <li>Fetching and decrypting split lines for response building
 *   <li>Explicit deletion of splits during transaction updates
 * </ul>
 *
 * <p><strong>Security:</strong> Split descriptions are encrypted with the same AES-256-GCM scheme
 * used for transaction descriptions and notes.
 *
 * <p>Requirement REQ-SPL-1.2: Sum validation (must sum exactly)
 *
 * <p>Requirement REQ-SPL-1.5: Splits only valid for INCOME/EXPENSE
 *
 * <p>Requirement REQ-SPL-2.6: Validate split amounts server-side
 *
 * <p>Requirement REQ-SPL-2.7: Delete all splits when parent is deleted
 *
 * @see TransactionSplit
 * @see TransactionSplitRepository
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class TransactionSplitService {

    private final TransactionSplitRepository splitRepository;
    private final CategoryRepository categoryRepository;
    private final EncryptionService encryptionService;
    private final CurrencyTypeResolver currencyTypeResolver;

    // -----------------------------------------------------------------------
    // Validation
    // -----------------------------------------------------------------------

    /**
     * Validates that the provided split request list is consistent with the parent transaction.
     *
     * <p>Rules checked:
     *
     * <ol>
     *   <li>Splits are only allowed for INCOME and EXPENSE transactions.
     *   <li>If splits are provided, there must be at least 2 entries.
     *   <li>The net sum in the parent direction must equal {@code totalAmount} exactly.
     * </ol>
     *
     * @param totalAmount the parent transaction amount
     * @param transactionType the type of the parent transaction
     * @param splits the list of split requests (may be null/empty)
     * @throws InvalidTransactionException if any validation rule is violated
     *     <p>Requirement REQ-SPL-1.2: Sum must equal parent amount exactly
     *     <p>Requirement REQ-SPL-1.5: Splits only for INCOME/EXPENSE
     *     <p>Requirement REQ-SPL-2.6: Server-side amount validation
     */
    @Transactional(
            propagation = org.springframework.transaction.annotation.Propagation.SUPPORTS,
            readOnly = true,
            noRollbackFor = InvalidTransactionException.class)
    public void validateSplits(
            BigDecimal totalAmount,
            TransactionType transactionType,
            List<TransactionSplitRequest> splits) {

        if (CollectionUtils.isEmpty(splits)) {
            return; // No splits — nothing to validate
        }

        // REQ-SPL-1.5: Splits are only valid for INCOME and EXPENSE
        if (transactionType == TransactionType.TRANSFER) {
            throw new InvalidTransactionException(
                    "Split transactions are not supported for TRANSFER type transactions");
        }

        // At least 2 splits make sense (1 split is pointless)
        if (splits.size() < 2) {
            throw new InvalidTransactionException(
                    "A split transaction must have at least 2 split entries");
        }

        // Compare the stored amounts exactly; rounding would hide crypto imbalances.
        BigDecimal splitSum = BigDecimal.ZERO;
        boolean hasCategoryLine = false;
        for (TransactionSplitRequest line : splits) {
            BigDecimal amount = positiveAmount(line);
            if (line.getDirection() == TransactionType.TRANSFER) {
                throw new InvalidTransactionException(
                        "Choose INCOME or EXPENSE for the split direction");
            }
            if (line.getToAccountId() == null) {
                hasCategoryLine = true;
                if (line.getTransferAmount() != null || line.getTransferTransactionId() != null) {
                    throw new InvalidTransactionException(
                            "A transfer split requires another account");
                }
            } else if (line.getCategoryId() != null || line.getLoanComponent() != null) {
                throw new InvalidTransactionException(
                        "A transfer split cannot have a category or loan component");
            }
            splitSum =
                    line.getDirection() == null || line.getDirection() == transactionType
                            ? splitSum.add(amount)
                            : splitSum.subtract(amount);
        }
        if (!hasCategoryLine) {
            throw new InvalidTransactionException("Include at least one expense or income line");
        }
        BigDecimal expected = totalAmount;
        BigDecimal difference = expected.subtract(splitSum).abs();

        if (difference.compareTo(BigDecimal.ZERO) != 0) {
            throw new InvalidTransactionException(
                    String.format(
                            "Split amounts must sum exactly to the transaction amount: "
                                    + "splits sum to %s but the transaction amount is %s "
                                    + "(difference %s)",
                            splitSum.stripTrailingZeros().toPlainString(),
                            expected.stripTrailingZeros().toPlainString(),
                            difference.stripTrailingZeros().toPlainString()));
        }

        log.debug(
                "Split validation passed: {} splits, sum={}, expected={}",
                splits.size(),
                splitSum,
                expected);
    }

    /**
     * Reconciles imported split amounts so they sum EXACTLY to {@code total}, absorbing legitimate
     * per-line rounding residue via {@link MoneyAllocation}. Differences too large to be rounding
     * (beyond one minor unit per line) throw {@link InvalidTransactionException}.
     *
     * @param total the parent transaction amount (authoritative)
     * @param currency ISO 4217 code of the transaction, used to pick the minor-unit scale
     * @param splits the imported split requests; each split amount must be non-null
     * @return new split requests with reconciled amounts (category/description preserved)
     */
    @Transactional(
            propagation = org.springframework.transaction.annotation.Propagation.SUPPORTS,
            readOnly = true,
            noRollbackFor = InvalidTransactionException.class)
    public List<TransactionSplitRequest> reconcileForImport(
            BigDecimal total, String currency, List<TransactionSplitRequest> splits) {
        if (CollectionUtils.isEmpty(splits)) {
            return splits == null ? List.of() : splits;
        }
        // The signed allocations and paired principal are authoritative. Never distribute
        // their absolute sum as a rounding difference. validateSplits checks the net next.
        if (splits.stream()
                .anyMatch(
                        s ->
                                s != null
                                        && (s.getDirection() != null
                                                || s.getToAccountId() != null))) {
            return splits;
        }
        // Already-balanced imports retain their source precision, even beyond display precision.
        if (sumPositiveSplits(splits).compareTo(total) == 0) {
            return splits;
        }
        int scale = currencyTypeResolver.decimalsFor(currency);
        // A transaction amount with finer precision than the currency's minor unit cannot be split
        // into exactly-summing minor-unit lines; reject it explicitly so a successful reconcile
        // always satisfies the exact validateSplits check.
        if (total.stripTrailingZeros().scale() > scale) {
            throw new InvalidTransactionException(
                    String.format(
                            "Cannot reconcile split amounts: transaction amount %s has finer "
                                    + "precision than the %s minor unit (scale %d)",
                            total.toPlainString(), currency, scale));
        }
        List<BigDecimal> amounts =
                splits.stream()
                        .map(TransactionSplitRequest::getAmount)
                        .collect(Collectors.toList());
        MoneyAllocation.ReconcileResult result = MoneyAllocation.reconcile(total, amounts, scale);
        if (result.grossMismatch()) {
            throw new InvalidTransactionException(
                    String.format(
                            "Imported split amounts do not sum to the transaction amount %s "
                                    + "(currency %s)",
                            total, currency));
        }
        List<BigDecimal> fixed = result.parts();
        List<TransactionSplitRequest> out = new ArrayList<>(splits.size());
        for (int i = 0; i < splits.size(); i++) {
            TransactionSplitRequest src = splits.get(i);
            out.add(
                    TransactionSplitRequest.builder()
                            .categoryId(src.getCategoryId())
                            .amount(fixed.get(i))
                            .description(src.getDescription())
                            .tags(src.getTags())
                            .loanComponent(src.getLoanComponent())
                            .build());
        }
        return out;
    }

    private BigDecimal sumPositiveSplits(List<TransactionSplitRequest> splits) {
        return splits.stream().map(this::positiveAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
    }

    private BigDecimal positiveAmount(TransactionSplitRequest split) {
        BigDecimal amount = split == null ? null : split.getAmount();
        if (amount == null || amount.signum() <= 0) {
            throw new InvalidTransactionException("Split amounts must be positive");
        }
        BigDecimal normalized = amount.stripTrailingZeros();
        if (normalized.scale() > 18 || normalized.precision() - normalized.scale() > 26) {
            throw new InvalidTransactionException("Split amount exceeds supported precision");
        }
        return amount;
    }

    // -----------------------------------------------------------------------
    // Persistence
    // -----------------------------------------------------------------------

    /**
     * Persists (or replaces) all splits for a transaction.
     *
     * <p>Uses a delete-and-insert strategy: all existing splits for {@code transactionId} are
     * deleted first, then the new ones are inserted. This is safe because it happens within the
     * same database transaction.
     *
     * <p>If {@code splits} is null or empty, only the delete step is executed (all existing splits
     * are removed).
     *
     * @param transactionId the parent transaction ID
     * @param splits the new split list (may be null/empty to clear splits)
     * @param encryptionKey AES-256 key for encrypting descriptions
     *     <p>Requirement REQ-SPL-2.1: Save splits on create
     *     <p>Requirement REQ-SPL-2.2: Replace splits on update
     */
    public void saveSplits(Long transactionId, List<TransactionSplitRequest> splits) {
        saveSplits(transactionId, splits, null, Map.of());
    }

    /** Only the posting service can supply newly created or verified transfer links. */
    void saveSplits(
            Long transactionId,
            List<TransactionSplitRequest> splits,
            Transaction parent,
            Map<Integer, Transaction> links) {
        // Delete existing splits first (replace semantics)
        splitRepository.deleteByTransactionId(transactionId);
        splitRepository.flush(); // Ensure deletes are flushed before inserts

        if (CollectionUtils.isEmpty(splits)) {
            log.debug("No splits to save for transaction {}", transactionId);
            return;
        }

        List<TransactionSplit> entities = new ArrayList<>(splits.size());
        for (TransactionSplitRequest req : splits) {
            Transaction link = links.get(entities.size());
            if ((req.getToAccountId() != null) != (link != null)) {
                throw new InvalidTransactionException("Missing split transfer posting");
            }
            TransactionSplit split =
                    TransactionSplit.builder()
                            .transactionId(transactionId)
                            .direction(req.getDirection())
                            .transaction(parent)
                            .transferTransaction(link)
                            .transferTransactionId(link == null ? null : link.getId())
                            .categoryId(req.getCategoryId())
                            .amount(req.getAmount())
                            .tags(req.getTags())
                            .loanComponent(req.getLoanComponent())
                            .build();

            // Description set directly — JPA converter handles encryption
            if (req.getDescription() != null && !req.getDescription().isBlank()) {
                split.setDescription(req.getDescription());
            }

            entities.add(split);
        }

        splitRepository.saveAll(entities);
        log.debug("Saved {} splits for transaction {}", entities.size(), transactionId);
    }

    @Transactional(readOnly = true)
    public boolean hasTransfers(Long transactionId) {
        return splitRepository.existsByTransactionIdAndTransferTransactionIdIsNotNull(
                transactionId);
    }

    @Transactional(readOnly = true)
    public java.util.Optional<TransactionSplit> owningSplit(Long posting, Long userId) {
        return splitRepository.findOwningSplit(posting, userId);
    }

    /**
     * Explicitly deletes all split lines for a given transaction.
     *
     * <p>This is primarily used as a service-layer operation during transaction soft-delete. The
     * database FK {@code ON DELETE CASCADE} also handles this automatically on hard-delete.
     *
     * @param transactionId the parent transaction ID
     *     <p>Requirement REQ-SPL-2.7: Delete all splits when parent is deleted
     */
    public void deleteSplitsForTransaction(Long transactionId) {
        splitRepository.deleteByTransactionId(transactionId);
        log.debug("Deleted all splits for transaction {}", transactionId);
    }

    // -----------------------------------------------------------------------
    // Retrieval
    // -----------------------------------------------------------------------

    /**
     * Fetches and decrypts all splits for a single transaction, building the full {@link
     * TransactionSplitResponse} list with denormalized category data.
     *
     * @param transactionId the parent transaction ID
     * @param encryptionKey AES-256 key for decrypting descriptions
     * @return ordered list of decrypted split responses (may be empty)
     *     <p>Requirement REQ-SPL-2.3: Return splits in single-transaction GET
     *     <p>Requirement REQ-SPL-2.5: Dedicated endpoint retrieval
     */
    @Transactional(readOnly = true)
    public List<TransactionSplitResponse> getSplitsForTransaction(Long transactionId) {
        List<TransactionSplit> splits = splitRepository.findByTransactionIdOrderById(transactionId);
        return splits.stream().map(split -> toResponse(split)).collect(Collectors.toList());
    }

    /**
     * Fetches and decrypts splits for a batch of transaction IDs, grouped by transaction ID.
     *
     * <p>Used when building list/search responses to avoid N+1 query issues.
     *
     * @param transactionIds list of parent transaction IDs
     * @param encryptionKey AES-256 key for decrypting descriptions
     * @return map from transactionId to its list of split responses
     *     <p>Requirement REQ-SPL-2.4: Include splits in list responses
     */
    @Transactional(readOnly = true)
    public Map<Long, List<TransactionSplitResponse>> getSplitsForTransactions(
            List<Long> transactionIds) {

        if (CollectionUtils.isEmpty(transactionIds)) {
            return Map.of();
        }

        Map<Long, List<TransactionSplitResponse>> splits = new HashMap<>();
        for (int offset = 0; offset < transactionIds.size(); offset += 500) {
            List<Long> batch =
                    transactionIds.subList(offset, Math.min(offset + 500, transactionIds.size()));
            for (TransactionSplit split : splitRepository.findByTransactionIdIn(batch)) {
                splits.computeIfAbsent(split.getTransactionId(), ignored -> new ArrayList<>())
                        .add(toResponse(split));
            }
        }
        return splits;
    }

    // -----------------------------------------------------------------------
    // Helpers
    // -----------------------------------------------------------------------

    /**
     * Includes split-only tags in autocomplete and filtering without promoting them to the parent.
     */
    @Transactional(readOnly = true)
    public Map<Long, List<String>> getTagsForTransactions(List<Long> transactionIds) {
        Map<Long, List<String>> tags = new HashMap<>();
        for (int offset = 0; offset < transactionIds.size(); offset += 500) {
            List<Long> batch =
                    transactionIds.subList(offset, Math.min(offset + 500, transactionIds.size()));
            for (TransactionSplit split : splitRepository.findByTransactionIdIn(batch)) {
                if (split.getTags() != null && !split.getTags().isBlank()) {
                    tags.computeIfAbsent(split.getTransactionId(), ignored -> new ArrayList<>())
                            .addAll(
                                    Arrays.stream(split.getTags().split(","))
                                            .map(String::trim)
                                            .filter(tag -> !tag.isEmpty())
                                            .toList());
                }
            }
        }
        return tags;
    }

    /**
     * Converts a {@link TransactionSplit} entity to a {@link TransactionSplitResponse}, decrypting
     * the description and denormalizing category metadata.
     *
     * @param split the entity to convert
     * @param encryptionKey AES-256 key for decryption
     * @return the populated response DTO
     */
    private TransactionSplitResponse toResponse(TransactionSplit split) {
        TransactionSplitResponse.TransactionSplitResponseBuilder builder =
                TransactionSplitResponse.builder()
                        .id(split.getId())
                        .transactionId(split.getTransactionId())
                        .direction(split.getDirection())
                        .categoryId(split.getCategoryId())
                        .loanComponent(split.getLoanComponent())
                        .tags(
                                split.getTags() == null
                                        ? List.of()
                                        : Arrays.stream(split.getTags().split(","))
                                                .map(String::trim)
                                                .filter(tag -> !tag.isEmpty())
                                                .distinct()
                                                .toList())
                        .amount(split.getAmount());

        // Description already decrypted by JPA converter
        if (split.getDescription() != null && !split.getDescription().isBlank()) {
            builder.description(split.getDescription());
        }

        // Legacy rows may contain invalid category references. Never disclose another owner's
        // metadata.
        org.openfinance.entity.Transaction parent = split.getTransaction();
        if (parent != null && split.isTransfer()) {
            Transaction other = split.getTransferTransaction();
            if (other == null
                    || !parent.getUserId().equals(other.getUserId())
                    || Boolean.TRUE.equals(other.getIsDeleted())) {
                throw new InvalidTransactionException("Invalid split transfer posting");
            }
            builder.transferTransactionId(other.getId())
                    .toAccountId(other.getAccountId())
                    .transferAmount(other.getAmount())
                    .transferCurrency(other.getCurrency());
            if (other.getAccount() != null
                    && parent.getUserId().equals(other.getAccount().getUserId())) {
                builder.toAccountName(other.getAccount().getName());
            }
        }
        if (parent != null && split.getCategoryId() != null) {
            categoryRepository
                    .findByIdAndUserId(split.getCategoryId(), parent.getUserId())
                    .ifPresentOrElse(
                            category ->
                                    builder.categoryName(category.getName())
                                            .categoryIcon(category.getIcon())
                                            .categoryColor(category.getColor()),
                            () -> builder.categoryId(null));
        }

        return builder.build();
    }
}
