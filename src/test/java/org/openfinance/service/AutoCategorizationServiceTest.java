package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.entity.Transaction;
import org.openfinance.repository.TransactionRepository;
import org.springframework.data.domain.PageRequest;

@ExtendWith(MockitoExtension.class)
class AutoCategorizationServiceTest {

    @Test
    void importedPayeeCaseMatchingDoesNotDependOnTheServerLanguage() {
        Locale original = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            when(transactionRepository.findCategorizationHistory(1L, PageRequest.of(0, 2000)))
                    .thenReturn(
                            List.of(Transaction.builder().categoryId(1L).payee("IKEA").build()));
            AutoCategorizationService.Prediction result =
                    predict(ImportedTransaction.builder().payee("ikea").build());
            assertEquals(1L, result.categoryId());
            assertEquals("IKEA", result.suggestedPayee());
            assertEquals(1.0, result.confidenceScore());
        } finally {
            Locale.setDefault(original);
        }
    }

    @Mock private TransactionRepository transactionRepository;

    @InjectMocks private AutoCategorizationService autoCategorizationService;

    private Transaction historicAmazon;
    private Transaction historicUberEats;

    @BeforeEach
    void setUp() {
        // Setup mock historical transactions
        historicAmazon =
                Transaction.builder()
                        .id(100L)
                        .categoryId(1L)
                        .payee("Amazon")
                        .description("AMAZON MKTPLACE PMTS") // Historic raw text might be stored in
                        // description
                        .build();

        historicUberEats =
                Transaction.builder()
                        .id(101L)
                        .categoryId(2L)
                        .payee("Uber Eats")
                        .description("UBER EATS AMSTERDAM")
                        .build();
    }

    @Test
    void historyDistinguishesMerchantsInNotesWhenTwoTransactionsShareTheSameBankLabel() {
        historicAmazon.setPayee("FACTURE CARTE");
        historicAmazon.setDescription("FACTURE CARTE");
        historicAmazon.setNotes("Amazon");
        historicUberEats.setPayee("FACTURE CARTE");
        historicUberEats.setDescription("FACTURE CARTE");
        historicUberEats.setNotes("DU 071026 UBER");
        when(transactionRepository.findCategorizationHistory(1L, PageRequest.of(0, 2000)))
                .thenReturn(List.of(historicAmazon, historicUberEats));
        ImportedTransaction row =
                ImportedTransaction.builder().payee("FACTURE CARTE").memo("DU 071026 UBER").build();
        assertEquals(2L, predict(row).categoryId());
    }

    private AutoCategorizationService.Prediction predict(ImportedTransaction row) {
        return autoCategorizationService.predictCategories(List.of(row), 1L).get(0);
    }

    @Test
    void aBatchKeepsTheOriginalIndicesAndReadsHistoryOnce() {
        when(transactionRepository.findCategorizationHistory(1L, PageRequest.of(0, 2000)))
                .thenReturn(List.of(historicAmazon, historicUberEats));
        List<ImportedTransaction> rows =
                List.of(
                        ImportedTransaction.builder().payee("UBER EATS AMSTERDAM").build(),
                        ImportedTransaction.builder().payee("Other").build(),
                        ImportedTransaction.builder().payee("AMAZON MKTPLACE PMTS").build());
        Map<Integer, AutoCategorizationService.Prediction> results =
                autoCategorizationService.predictCategories(rows, 1L);
        assertThat(results).containsOnlyKeys(0, 2);
        assertThat(results.get(0).categoryId()).isEqualTo(2L);
        assertThat(results.get(2).categoryId()).isEqualTo(1L);
        verify(transactionRepository).findCategorizationHistory(1L, PageRequest.of(0, 2000));
    }

    @Test
    void predictsCategoryAndPayeeForSimilarAmazonTransaction() {
        // Arrange
        when(transactionRepository.findCategorizationHistory(1L, PageRequest.of(0, 2000)))
                .thenReturn(List.of(historicAmazon, historicUberEats));

        ImportedTransaction importedTx =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .amount(BigDecimal.valueOf(-15.99))
                        .payee("AMAZON MKTPLACE PMTS AMZN.COM/BILL WA") // Similar to historical,
                        // slightly
                        // mutated
                        .memo(null)
                        .build();

        // Act
        AutoCategorizationService.Prediction result = predict(importedTx);

        // Assert
        assertEquals(1L, result.categoryId());
        assertEquals("Amazon", result.suggestedPayee());
        assertTrue(result.confidenceScore() >= 0.4); // Confidence should be reasonably high
    }

    @Test
    void predictsCategoryAndPayeeForSimilarUberEatsTransaction() {
        // Arrange
        when(transactionRepository.findCategorizationHistory(1L, PageRequest.of(0, 2000)))
                .thenReturn(List.of(historicAmazon, historicUberEats));

        ImportedTransaction importedTx =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .amount(BigDecimal.valueOf(-25.50))
                        .payee("UBER EATS AMSTERDAM NOORD") // intersection 3, union 4 => 0.75 >
                        // 0.4 threshold
                        .memo(null)
                        .build();

        // Act
        AutoCategorizationService.Prediction result = predict(importedTx);

        // Assert
        assertEquals(2L, result.categoryId());
        assertEquals("Uber Eats", result.suggestedPayee());
        assertTrue(result.confidenceScore() >= 0.4);
    }

    @Test
    void doesNotPredictWhenSimilarityIsLow() {
        // Arrange
        when(transactionRepository.findCategorizationHistory(1L, PageRequest.of(0, 2000)))
                .thenReturn(List.of(historicAmazon, historicUberEats));

        ImportedTransaction importedTx =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .amount(BigDecimal.valueOf(-50.00))
                        .payee("STARBUCKS STORE 12345") // Completely unrelated to Amazon/Uber Eats
                        .memo("COFFEE")
                        .build();

        // Act
        AutoCategorizationService.Prediction result = predict(importedTx);

        // Assert
        assertThat(result).isNull();
    }
}
