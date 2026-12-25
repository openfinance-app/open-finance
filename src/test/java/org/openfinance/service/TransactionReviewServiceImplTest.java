package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doAnswer;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.dto.PayeeResponse;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.TransactionReview.Entry;
import org.openfinance.dto.TransactionReview.Reason;
import org.openfinance.entity.Category;
import org.openfinance.entity.TransactionType;
import org.openfinance.repository.CategoryRepository;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.PageRequest;

@ExtendWith(MockitoExtension.class)
@DisplayName("Posted transaction suggestions")
class TransactionReviewServiceImplTest {
    private static final long OWNER = 19L;
    private static final PageRequest PAGE = PageRequest.of(0, 100);

    @Mock private TransactionService transactions;
    @Mock private TransactionRuleService rules;
    @Mock private PayeeService payees;
    @Mock private AutoCategorizationService history;
    @Mock private AICategorizationService ai;
    @Mock private CategoryRepository categories;
    @InjectMocks private TransactionReviewServiceImpl reviews;

    @Test
    void onlyUnresolvedEligibleRowsAreSentToTheClassifier() {
        List<TransactionResponse> booked =
                List.of(
                        row("Rule"),
                        row("History"),
                        row("Unknown"),
                        row("Skip"),
                        row("Already categorized"),
                        row("Transfer"),
                        row("Split"));
        booked.get(4).setCategoryId(40L);
        booked.get(5).setTransferId("transfer");
        booked.get(6).setHasSplits(true);
        when(transactions.forReview(OWNER, false, PAGE)).thenReturn(new PageImpl<>(booked));
        stubRuleAndHistorySuggestions();
        stubClassifier();

        List<Entry> result = reviews.preview(OWNER, Reason.MISSING_PAYEE, PAGE).getContent();
        assertThat(result)
                .extracting(Entry::category)
                .containsExactly("Rail", null, "Meals", null, null, null, null);
        assertThat(result.get(1).categoryId()).isEqualTo(20L);
        assertThat(result.get(1).payee()).isEqualTo("Bakery");
        assertThat(result.get(2).validationErrors()).containsExactly("AI_MATCH: Meals");
        assertThat(booked.get(2).getNotes()).isNull();
        assertThat(booked.getFirst().getAmount()).isEqualByComparingTo("12.50");
    }

    private void stubRuleAndHistorySuggestions() {
        when(rules.applyRules(anyList(), eq(OWNER)))
                .thenAnswer(
                        call -> {
                            List<ImportedTransaction> drafts = call.getArgument(0);
                            assertThat(drafts.getFirst().getAmount())
                                    .isEqualByComparingTo("-12.50");
                            drafts.getFirst().setCategory("Rail");
                            drafts.get(3).addValidationError("RULE_SKIP: Ignore");
                            return Set.of(0, 3);
                        });
        doAnswer(
                        call -> {
                            List<ImportedTransaction> drafts = call.getArgument(0);
                            assertThat(drafts)
                                    .extracting(ImportedTransaction::getDescription)
                                    .containsExactly(
                                            "History",
                                            "Unknown",
                                            "Already categorized",
                                            "Transfer",
                                            "Split");
                            drafts.getFirst().setSourceCategoryId(20L);
                            drafts.getFirst().setPayee("Bakery");
                            return null;
                        })
                .when(history)
                .suggestMissingAssignments(anyList(), eq(OWNER));
    }

    private void stubClassifier() {
        List<Category> available = List.of(Category.builder().name("Meals").id(10L).build());
        when(categories.findByUserId(OWNER)).thenReturn(available);
        doAnswer(
                        call -> {
                            List<ImportedTransaction> drafts = call.getArgument(0);
                            assertThat(drafts)
                                    .extracting(ImportedTransaction::getMemo)
                                    .containsExactly("Unknown");
                            drafts.getFirst().setCategory("Meals");
                            drafts.getFirst().addValidationError("AI_MATCH: Meals");
                            return null;
                        })
                .when(ai)
                .categorizeWithAI(anyList(), eq(available));
    }

    @Test
    void unavailableClassifierLeavesManualReviewAvailable() {
        TransactionResponse original = row("Unknown");
        when(transactions.forReview(OWNER, true, PAGE))
                .thenReturn(new PageImpl<>(List.of(original)));
        doThrow(new IllegalStateException("Provider unavailable"))
                .when(ai)
                .categorizeWithAI(anyList(), anyList());
        Entry entry = reviews.preview(OWNER, Reason.UNCATEGORIZED, PAGE).getContent().getFirst();
        assertThat(entry.validationErrors()).containsExactly("AI_UNAVAILABLE:");
        assertThat(entry.transaction()).isSameAs(original);
        assertThat(entry.category()).isNull();
        assertThat(entry.payee()).isNull();
    }

    @Test
    void payeeRulesCannotRedirectAnExistingPayeesDefaultCategory() {
        TransactionResponse original = row("Rail ticket");
        original.setPayee("City Rail");
        when(transactions.forReview(OWNER, true, PAGE))
                .thenReturn(new PageImpl<>(List.of(original)));
        when(rules.applyRules(anyList(), eq(OWNER)))
                .thenAnswer(
                        call -> {
                            List<ImportedTransaction> drafts = call.getArgument(0);
                            drafts.getFirst().setPayee("Other payee");
                            return Set.of(0);
                        });
        when(payees.getActivePayees(OWNER))
                .thenReturn(
                        List.of(
                                PayeeResponse.builder().name("city rail").categoryId(10L).build(),
                                PayeeResponse.builder()
                                        .name("Other payee")
                                        .categoryId(20L)
                                        .build()));
        Entry entry = reviews.preview(OWNER, Reason.UNCATEGORIZED, PAGE).getContent().getFirst();
        assertThat(entry.categoryId()).isEqualTo(10L);
        assertThat(entry.payee()).isNull();
        assertThat(entry.transaction().getPayee()).isEqualTo("City Rail");
        verifyNoInteractions(history, ai);
    }

    @Test
    void emptyReviewDoesNotTriggerPrediction() {
        when(transactions.forReview(OWNER, true, PAGE)).thenReturn(Page.empty(PAGE));
        assertThat(reviews.preview(OWNER, Reason.UNCATEGORIZED, PAGE)).isEmpty();
        verifyNoInteractions(rules, payees, history, ai, categories);
    }

    private TransactionResponse row(String description) {
        return TransactionResponse.builder()
                .type(TransactionType.EXPENSE)
                .description(description)
                .amount(new BigDecimal("12.50"))
                .currency("EUR")
                .build();
    }
}
