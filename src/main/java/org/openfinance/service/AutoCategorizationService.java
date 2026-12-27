package org.openfinance.service;

import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import org.openfinance.dto.ImportedTransaction;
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

    // Minimum similarity score (Jaccard index) to accept a historical match
    // automatically
    private static final double SIMILARITY_THRESHOLD = 0.4;

    /** A leaf name alone cannot identify the category of the matched transaction. */
    public record Prediction(Long categoryId, String suggestedPayee, double confidenceScore) {}

    /** Match a batch against one snapshot of recent history, keyed by input row index. */
    @Transactional(readOnly = true)
    public Map<Integer, Prediction> predictCategories(List<ImportedTransaction> rows, Long userId) {
        if (rows.isEmpty()) return Map.of();
        List<Candidate> history = history(userId);
        Map<Integer, Prediction> predictions = new HashMap<>();
        for (int i = 0; i < rows.size(); i++) {
            Optional<Prediction> prediction = match(tokens(rows.get(i)), history);
            if (prediction.isPresent()) predictions.put(i, prediction.get());
        }
        return predictions;
    }

    private record Candidate(Long categoryId, String payee, Set<String> tokens) {}

    /** Posted review works with local category IDs directly. */
    @Transactional(readOnly = true)
    public void suggestMissingAssignments(List<ImportedTransaction> rows, Long userId) {
        predictCategories(rows, userId)
                .forEach(
                        (index, result) -> {
                            ImportedTransaction row = rows.get(index);
                            if (row.getSourceCategoryId() == null)
                                row.setSourceCategoryId(result.categoryId());
                            if (row.getPayee() == null || row.getPayee().isBlank())
                                row.setPayee(result.suggestedPayee());
                            row.setCategorizationConfidence(result.confidenceScore());
                            row.addValidationError("AUTO-MATCH: Transaction history");
                        });
    }

    private List<Candidate> history(Long userId) {
        return transactionRepository
                .findCategorizationHistory(userId, PageRequest.of(0, 2000))
                .stream()
                .filter(
                        row ->
                                row.getCategoryId() != null
                                        && row.getPayee() != null
                                        && !row.getPayee().isBlank())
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

    private Optional<Prediction> match(Set<String> tokens, List<Candidate> history) {
        if (tokens.isEmpty()) return Optional.empty();
        Prediction best = null;
        for (Candidate candidate : history) {
            double score = calculateJaccardSimilarity(tokens, candidate.tokens());
            if (score >= SIMILARITY_THRESHOLD && (best == null || score > best.confidenceScore())) {
                best = new Prediction(candidate.categoryId(), candidate.payee(), score);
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
