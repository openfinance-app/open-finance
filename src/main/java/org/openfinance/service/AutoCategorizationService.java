package org.openfinance.service;

import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.entity.Transaction;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.TransactionRepository;
import org.springframework.data.domain.PageRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service for automatically categorizing imported transactions and assigning payees based on the
 * user's transaction history using a token-based similarity approach.
 */
@Service
@RequiredArgsConstructor
public class AutoCategorizationService {

    private final TransactionRepository transactionRepository;
    private final CategoryRepository categoryRepository;

    // Minimum similarity score (Jaccard index) to accept a historical match
    // automatically
    private static final double SIMILARITY_THRESHOLD = 0.4;

    /** Prediction result containing suggested category and payee. */
    public record Prediction(
            String suggestedCategoryName, String suggestedPayee, double confidenceScore) {}

    /**
     * Predicts the category and payee for a given imported transaction based on user's past
     * transactions.
     *
     * @param importedTx The imported transaction to analyze
     * @param userId The ID of the user
     * @return Optional Prediction if a confident match is found
     */
    @Transactional(readOnly = true)
    public Optional<Prediction> predictCategoryAndPayee(
            ImportedTransaction importedTx, Long userId) {
        Set<String> tokens = tokens(importedTx);
        if (tokens.isEmpty()) return Optional.empty();
        List<Candidate> history = candidates(transactionRepository.findByUserId(userId));
        return match(tokens, history)
                .flatMap(
                        result ->
                                categoryRepository
                                        .findById(result.categoryId())
                                        .map(
                                                category ->
                                                        new Prediction(
                                                                category.getName(),
                                                                result.payee(),
                                                                result.score())));
    }

    private record Candidate(Long categoryId, String payee, Set<String> tokens) {}

    private record Match(Long categoryId, String payee, double score) {}

    /** Read and tokenize the user's recent history once for the whole review page. */
    @Transactional(readOnly = true)
    public void suggestMissingAssignments(List<ImportedTransaction> rows, Long userId) {
        if (rows.isEmpty()) return;
        List<Candidate> history =
                candidates(
                        transactionRepository.findCategorizationHistory(
                                userId, PageRequest.of(0, 2000)));
        for (ImportedTransaction row : rows) {
            match(tokens(row), history)
                    .ifPresent(
                            result -> {
                                if (row.getSourceCategoryId() == null)
                                    row.setSourceCategoryId(result.categoryId());
                                if (row.getPayee() == null || row.getPayee().isBlank())
                                    row.setPayee(result.payee());
                                row.setCategorizationConfidence(result.score());
                                row.addValidationError("AUTO-MATCH: Transaction history");
                            });
        }
    }

    private List<Candidate> candidates(List<Transaction> transactions) {
        return transactions.stream()
                .filter(
                        row ->
                                row.getCategoryId() != null
                                        && row.getPayee() != null
                                        && !row.getPayee().isBlank())
                .limit(2000)
                .map(
                        row ->
                                new Candidate(
                                        row.getCategoryId(),
                                        row.getPayee(),
                                        tokenize(
                                                buildAnalysisString(
                                                        row.getPayee(),
                                                        row.getDescription(),
                                                        row.getNotes()))))
                .toList();
    }

    private Set<String> tokens(ImportedTransaction row) {
        return tokenize(
                buildAnalysisString(row.getPayee(), row.statementDescription(), row.getMemo()));
    }

    private Optional<Match> match(Set<String> tokens, List<Candidate> history) {
        if (tokens.isEmpty()) return Optional.empty();
        Match best = null;
        for (Candidate candidate : history) {
            double score = calculateJaccardSimilarity(tokens, candidate.tokens());
            if (score >= SIMILARITY_THRESHOLD && (best == null || score > best.score())) {
                best = new Match(candidate.categoryId(), candidate.payee(), score);
                if (score == 1) break;
            }
        }
        return Optional.ofNullable(best);
    }

    private String buildAnalysisString(String payee, String description, String notes) {
        return java.util.stream.Stream.of(payee, description, notes)
                .filter(java.util.Objects::nonNull)
                .collect(Collectors.joining(" "));
    }

    /** Tokenizes a string into lowercase alphanumeric tokens. */
    private Set<String> tokenize(String text) {
        if (text == null) {
            return Collections.emptySet();
        }
        // Replace non-alphanumeric with spaces and split
        String[] rawTokens =
                text.toLowerCase(java.util.Locale.ROOT).replaceAll("[^a-z0-9]", " ").split("\\s+");
        Set<String> tokens = new HashSet<>();
        for (String t : rawTokens) {
            if (t.length() > 1) { // Ignore single-character noise like random letters
                tokens.add(t);
            }
        }
        return tokens;
    }

    /**
     * Calculates the Jaccard similarity index between two sets of tokens. Jaccard Index =
     * (Intersection size) / (Union size)
     */
    private double calculateJaccardSimilarity(Set<String> set1, Set<String> set2) {
        if (set1.isEmpty() && set2.isEmpty()) return 1.0;
        if (set1.isEmpty() || set2.isEmpty()) return 0.0;

        int common = 0;
        for (String token : set1) {
            if (set2.contains(token)) common++;
        }
        return (double) common / (set1.size() + set2.size() - common);
    }
}
