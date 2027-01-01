package org.openfinance.specification;

import jakarta.persistence.criteria.CriteriaBuilder;
import jakarta.persistence.criteria.CriteriaQuery;
import jakarta.persistence.criteria.Predicate;
import jakarta.persistence.criteria.Root;
import jakarta.persistence.criteria.Subquery;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import org.openfinance.dto.TransactionSearchCriteria;
import org.openfinance.entity.ImportSession;
import org.openfinance.entity.PendingTransactionEdit;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.springframework.data.jpa.domain.Specification;

/**
 * JPA Specification builder for dynamic transaction queries.
 *
 * <p>This class creates type-safe JPA Criteria queries based on search criteria. It builds dynamic
 * WHERE clauses by combining multiple predicates with AND logic.
 *
 * <p><strong>Note on Encrypted Fields:</strong> The keyword search operates on encrypted
 * description/notes/payee fields, so it can only match exact encrypted values. For proper keyword
 * search, the service layer should decrypt fields before comparison (not ideal for large datasets).
 * This implementation provides basic database-level filtering; full-text search would require
 * decryption in application layer or use of searchable encryption.
 *
 * <p>Requirement REQ-2.3.5: Advanced transaction search with dynamic filters
 *
 * @see TransactionSearchCriteria
 * @see org.openfinance.entity.Transaction
 */
public class TransactionSpecification {

    /**
     * Builds a JPA Specification from search criteria.
     *
     * <p>Combines all non-null criteria with AND logic. If criteria has no filters, returns a
     * specification that matches all transactions for the given user.
     *
     * <p><strong>Generated Predicates:</strong>
     *
     * <ul>
     *   <li>userId = ? (always included for security)
     *   <li>isDeleted = false (always included, exclude soft-deleted)
     *   <li>keyword - LIKE search on description/notes/payee (if provided)
     *   <li>accountId = ? (if provided)
     *   <li>categoryId in the selected categories, optionally including unassigned lines
     *   <li>type matches a split line or an unsplit payment (if provided)
     *   <li>at least one split line exists (if hasSplits = true)
     *   <li>date BETWEEN ? AND ? (if dateFrom/dateTo provided)
     *   <li>amount BETWEEN ? AND ? (if amountMin/amountMax provided)
     *   <li>tags LIKE ? (if provided)
     *   <li>isReconciled = ? (if provided)
     *   <li>categoryId IS NULL (if noCategory = true)
     *   <li>payee IS NULL or payee = '' (if noPayee = true)
     * </ul>
     *
     * @param userId the user ID (required for security)
     * @param criteria the search criteria
     * @return JPA Specification for dynamic query building
     */
    public static Specification<Transaction> buildSpecification(
            Long userId, TransactionSearchCriteria criteria, List<Long> matchedIds) {
        return (root, query, criteriaBuilder) -> {
            List<Predicate> predicates = new ArrayList<>();

            // Always filter by userId (security)
            predicates.add(criteriaBuilder.equal(root.get("userId"), userId));
            if (criteria.getRecordId() != null) {
                predicates.add(criteriaBuilder.equal(root.get("id"), criteria.getRecordId()));
            }

            // Always exclude soft-deleted transactions
            predicates.add(criteriaBuilder.equal(root.get("isDeleted"), false));

            if (Boolean.TRUE.equals(criteria.getBankReviewPending())) {
                predicates.add(criteriaBuilder.isTrue(root.get("bankReviewPending")));
            }
            if (Boolean.TRUE.equals(criteria.getAiReviewPending())) {
                Subquery<Long> pending = query.subquery(Long.class);
                Root<PendingTransactionEdit> edit = pending.from(PendingTransactionEdit.class);
                pending.select(edit.get("transactionId"))
                        .where(criteriaBuilder.equal(edit.get("userId"), userId));
                predicates.add(root.get("id").in(pending));
            }
            if (Boolean.TRUE.equals(criteria.getBankSynced())) {
                // externalReference is encrypted. Use the import's durable, non-sensitive origin.
                Subquery<Long> bankSessions = query.subquery(Long.class);
                Root<ImportSession> session = bankSessions.from(ImportSession.class);
                bankSessions
                        .select(session.get("id"))
                        .where(
                                criteriaBuilder.equal(session.get("userId"), userId),
                                criteriaBuilder.equal(session.get("fileFormat"), "BANK"));
                predicates.add(root.get("importSessionId").in(bankSessions));
            }
            if (criteria.getImportSessionId() != null) {
                predicates.add(
                        criteriaBuilder.equal(
                                root.get("importSessionId"), criteria.getImportSessionId()));
            }

            // Limit to matchedIds if provided from FTS search
            if (matchedIds != null && !matchedIds.isEmpty()) {
                predicates.add(root.get("id").in(matchedIds));
            } else if (criteria.getKeyword() != null && !criteria.getKeyword().trim().isEmpty()) {
                // Fallback: search in unencrypted fields if FTS was not used or failed
                String pattern = "%" + criteria.getKeyword().toLowerCase(Locale.ROOT) + "%";
                predicates.add(
                        criteriaBuilder.or(
                                criteriaBuilder.like(
                                        criteriaBuilder.lower(root.get("payee")), pattern),
                                criteriaBuilder.like(
                                        criteriaBuilder.lower(root.get("tags")), pattern)));
            }

            // Filter by account
            if (criteria.getAccountId() != null) {
                predicates.add(
                        criteriaBuilder.equal(root.get("accountId"), criteria.getAccountId()));
            }

            // Filter by linked real estate property
            if (criteria.getRealEstateId() != null) {
                // Converted holdings retain their original asset link. Include that ledger
                // without rewriting its financial classification or duplicating cost entries.
                Subquery<Long> propertyAsset = query.subquery(Long.class);
                Root<RealEstateProperty> property = propertyAsset.from(RealEstateProperty.class);
                propertyAsset
                        .select(property.get("assetId"))
                        .where(
                                criteriaBuilder.equal(
                                        property.get("id"), criteria.getRealEstateId()),
                                criteriaBuilder.equal(property.get("userId"), userId));
                predicates.add(
                        criteriaBuilder.or(
                                criteriaBuilder.equal(
                                        root.get("realEstateId"), criteria.getRealEstateId()),
                                root.get("assetId").in(propertyAsset)));
            }

            // Filter by linked asset
            if (criteria.getAssetId() != null) {
                predicates.add(criteriaBuilder.equal(root.get("assetId"), criteria.getAssetId()));
            }

            // Filter by linked liability
            if (criteria.getLiabilityId() != null) {
                Subquery<Long> sourceAccount = query.subquery(Long.class);
                Root<org.openfinance.entity.Liability> liability =
                        sourceAccount.from(org.openfinance.entity.Liability.class);
                sourceAccount
                        .select(liability.get("convertedFromAccountId"))
                        .where(
                                criteriaBuilder.equal(
                                        liability.get("id"), criteria.getLiabilityId()),
                                criteriaBuilder.equal(liability.get("userId"), userId));
                predicates.add(
                        criteriaBuilder.or(
                                criteriaBuilder.equal(
                                        root.get("liabilityId"), criteria.getLiabilityId()),
                                root.get("accountId").in(sourceAccount)));
            }

            // Prefiltered payments already matched the category on the correct allocation.
            if (matchedIds == null && criteria.hasCategoryFilter()) {
                Predicate selected =
                        criteria.hasNamedCategories()
                                        && !Boolean.TRUE.equals(criteria.getNoCategory())
                                ? root.get("categoryId").in(criteria.requestedCategoryIds())
                                : criteriaBuilder.disjunction();
                if (criteria.acceptsUncategorized()) {
                    selected =
                            criteriaBuilder.or(
                                    selected, criteriaBuilder.isNull(root.get("categoryId")));
                }
                predicates.add(selected);
            }

            if (criteria.getType() != null || Boolean.TRUE.equals(criteria.getHasSplits())) {
                predicates.add(matchesPayment(root, query, criteriaBuilder, criteria));
            }
            if (Boolean.TRUE.equals(criteria.getExcludeTransfers())) {
                // Match CashFlowLines.eligible before pagination. A units-only entry has a
                // valuation but moves no cash, while an investment with a cash leg still counts.
                predicates.add(
                        criteriaBuilder.or(
                                criteriaBuilder.isNull(root.get("investmentQuantity")),
                                criteriaBuilder.isTrue(root.get("investmentCash"))));
                predicates.add(criteriaBuilder.isNull(root.get("transferId")));
                predicates.add(
                        criteriaBuilder.notEqual(
                                root.get("type"), org.openfinance.entity.TransactionType.TRANSFER));
            }

            // Filter by date range
            if (criteria.getDateFrom() != null) {
                predicates.add(
                        criteriaBuilder.greaterThanOrEqualTo(
                                root.get("date"), criteria.getDateFrom()));
            }
            if (criteria.getDateTo() != null) {
                predicates.add(
                        criteriaBuilder.lessThanOrEqualTo(root.get("date"), criteria.getDateTo()));
            }

            // Amount range filtering is handled in-memory in TransactionService
            // because the amount field is encrypted and SQL comparisons on ciphertext
            // are meaningless. IDs are pre-filtered and passed via matchedTransactionIds.

            // Filter by payee name
            if (matchedIds == null
                    && criteria.getPayee() != null
                    && !criteria.getPayee().trim().isEmpty()) {
                String payee = "%" + criteria.getPayee().toLowerCase(Locale.ROOT) + "%";
                predicates.add(
                        criteriaBuilder.like(criteriaBuilder.lower(root.get("payee")), payee));
            }

            // Filter by tags (contains search)
            // Encrypted parent/split tags are already matched by the service when IDs are provided.
            if (matchedIds == null
                    && criteria.getTags() != null
                    && !criteria.getTags().trim().isEmpty()) {
                String tags = "%" + criteria.getTags().toLowerCase(Locale.ROOT) + "%";
                predicates.add(criteriaBuilder.like(criteriaBuilder.lower(root.get("tags")), tags));
            }

            // Filter by reconciliation status
            if (criteria.getIsReconciled() != null) {
                predicates.add(
                        criteriaBuilder.equal(
                                root.get("isReconciled"), criteria.getIsReconciled()));
            }

            // Filter for transactions without a payee (payee IS NULL or empty string)
            if (matchedIds == null && Boolean.TRUE.equals(criteria.getNoPayee())) {
                predicates.add(
                        criteriaBuilder.or(
                                criteriaBuilder.isNull(root.get("payee")),
                                criteriaBuilder.equal(
                                        criteriaBuilder.trim(root.get("payee")), "")));
            }

            // Combine all predicates with AND logic
            return criteriaBuilder.and(predicates.toArray(new Predicate[0]));
        };
    }

    /** A split can contain income, expenses and transfers regardless of its net sign. */
    private static Predicate matchesPayment(
            Root<Transaction> root,
            CriteriaQuery<?> query,
            CriteriaBuilder builder,
            TransactionSearchCriteria criteria) {
        TransactionType type = criteria.getType();
        Predicate matchingLine =
                hasLine(
                        root,
                        query,
                        builder,
                        type,
                        Boolean.TRUE.equals(criteria.getExcludeTransfers()));
        if (Boolean.TRUE.equals(criteria.getHasSplits())) return matchingLine;
        if (type == TransactionType.TRANSFER) {
            return builder.or(
                    builder.isNotNull(root.get("transferId")),
                    builder.equal(root.get("type"), TransactionType.TRANSFER),
                    matchingLine);
        }
        return builder.or(
                matchingLine,
                builder.and(
                        builder.not(hasLine(root, query, builder, null, false)),
                        builder.equal(root.get("type"), type)));
    }

    /** Existence keeps pagination and totals at one row per payment regardless of line count. */
    private static Predicate hasLine(
            Root<Transaction> root,
            CriteriaQuery<?> query,
            CriteriaBuilder builder,
            TransactionType type,
            boolean excludeTransfers) {
        Subquery<Long> lines = query.subquery(Long.class);
        Root<TransactionSplit> line = lines.from(TransactionSplit.class);
        Predicate matches = builder.equal(line.get("transactionId"), root.get("id"));
        if (type == TransactionType.TRANSFER) {
            matches = builder.and(matches, builder.isNotNull(line.get("transferTransactionId")));
        } else if (type != null) {
            Predicate direction =
                    builder.equal(
                            builder.coalesce(
                                    line.<TransactionType>get("direction"),
                                    root.<TransactionType>get("type")),
                            type);
            matches = builder.and(matches, direction);
            if (excludeTransfers) {
                matches = builder.and(matches, builder.isNull(line.get("transferTransactionId")));
            }
        }
        lines.select(line.get("id")).where(matches);
        return builder.exists(lines);
    }
}
