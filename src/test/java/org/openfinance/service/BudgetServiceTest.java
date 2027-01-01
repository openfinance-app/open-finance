package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doNothing;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.BudgetHistoryEntry;
import org.openfinance.dto.BudgetHistoryResponse;
import org.openfinance.dto.BudgetProgressResponse;
import org.openfinance.dto.BudgetRequest;
import org.openfinance.dto.BudgetResponse;
import org.openfinance.dto.BudgetSummaryResponse;
import org.openfinance.entity.Budget;
import org.openfinance.entity.BudgetPeriod;
import org.openfinance.entity.Category;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.BudgetDataException;
import org.openfinance.exception.BudgetNotFoundException;
import org.openfinance.exception.CategoryNotFoundException;
import org.openfinance.mapper.BudgetMapper;
import org.openfinance.repository.BudgetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.util.ReportingClock;
import org.springframework.context.MessageSource;
import org.springframework.context.i18n.LocaleContextHolder;

/**
 * Unit tests for BudgetService.
 *
 * <p>Tests cover:
 *
 * <ul>
 *   <li>CRUD operations (create, read, update, delete)
 *   <li>Budget progress calculations
 *   <li>Budget summary generation
 *   <li>Validation and error handling
 *   <li>Encryption/decryption of budget amounts
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("BudgetService Unit Tests")
class BudgetServiceTest {

    // The February budget has ended and the annual budget has 30 days left.
    private static final Clock BUDGET_CLOCK =
            Clock.fixed(Instant.parse("2026-12-01T12:00:00Z"), ZoneOffset.UTC);

    @Mock private BudgetRepository budgetRepository;
    @Mock private org.openfinance.repository.BudgetAlertRepository budgetAlertRepository;

    @Mock private CategoryRepository categoryRepository;

    @Mock private TransactionRepository transactionRepository;

    @Mock private TransactionSplitRepository transactionSplitRepository;

    @Mock private BudgetMapper budgetMapper;

    @Mock private EncryptionService encryptionService;

    @Mock private OperationHistoryService operationHistoryService;

    @Mock private MessageSource messageSource;

    @Mock private CurrencyRepository currencyRepository;

    @Mock private SearchTokenService searchTokenService;

    @Mock private DefaultCurrencyProvider defaultCurrencyProvider;

    @Mock private ExchangeRateService exchangeRateService;

    @Mock private org.springframework.context.ApplicationEventPublisher events;

    @InjectMocks private BudgetService budgetService;

    private Category testCategory;
    private Budget testBudget;
    private BudgetRequest testRequest;
    private BudgetResponse testResponse;

    @Test
    void serializesAuthoritativeBudgetAmountWithoutBinaryRounding() throws Exception {
        com.fasterxml.jackson.databind.ObjectMapper json =
                new com.fasterxml.jackson.databind.ObjectMapper();
        com.fasterxml.jackson.databind.JsonNode amount =
                json.readTree(
                                json.writeValueAsString(
                                        BudgetResponse.builder()
                                                .amount(new BigDecimal("0.123456789012345678"))
                                                .build()))
                        .get("amount");
        assertThat(amount.isTextual()).isTrue();
        assertThat(amount.asText()).isEqualTo("0.123456789012345678");
    }

    @Test
    void advancingPeriodMovesTriggeredAlertsToHistoryAndCopiesOnlyConfiguration() {
        testBudget.setEndDate(LocalDate.of(2026, 1, 31));
        testRequest.setStartDate(LocalDate.of(2026, 2, 1));
        testRequest.setEndDate(LocalDate.of(2026, 2, 28));
        org.openfinance.entity.BudgetAlert old =
                org.openfinance.entity.BudgetAlert.builder()
                        .id(java.util.UUID.randomUUID())
                        .budget(testBudget)
                        .threshold(new BigDecimal("75"))
                        .lastTriggered(java.time.LocalDateTime.of(2026, 1, 20, 10, 0))
                        .isRead(false)
                        .build();
        when(budgetAlertRepository.findByBudgetId(testBudget.getId())).thenReturn(List.of(old));
        when(budgetRepository.save(any(Budget.class)))
                .thenAnswer(
                        i -> {
                            Budget b = i.getArgument(0);
                            b.setId(99L);
                            return b;
                        });
        Boolean preserved =
                org.springframework.test.util.ReflectionTestUtils.invokeMethod(
                        budgetService, "preservePreviousPeriod", testBudget, testRequest);
        assertThat(preserved).isTrue();
        assertThat(old.getBudget().getId()).isEqualTo(99L);
        assertThat(old.getBudget().getEndDate()).isEqualTo(LocalDate.of(2026, 1, 31));
        assertThat(old.getLastTriggered()).isNotNull();
        assertThat(old.isRead()).isFalse();
        verify(budgetAlertRepository)
                .save(
                        org.mockito.ArgumentMatchers.argThat(
                                alert ->
                                        alert != old
                                                && alert.getBudget() == testBudget
                                                && alert.getThreshold()
                                                                .compareTo(new BigDecimal("75"))
                                                        == 0
                                                && alert.getLastTriggered() == null
                                                && alert.isRead()));
    }

    @BeforeEach
    void setUp() {
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        // Create test category
        testCategory =
                Category.builder().id(1L).userId(1L).name("Groceries").isSystem(true).build();

        // Create test budget request
        testRequest =
                BudgetRequest.builder()
                        .categoryId(1L)
                        .amount(new BigDecimal("500.00"))
                        .currency("USD")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 1, 1))
                        .endDate(LocalDate.of(2026, 12, 31))
                        .rollover(false)
                        .notes("Monthly grocery budget")
                        .build();

        // Explicit one-time fixture: recurring allowances are covered by
        // BudgetInterestCorrectionIntegrationTest.
        testBudget =
                Budget.builder()
                        .id(1L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount("500.00")
                        .currency("USD")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 1, 1))
                        .endDate(LocalDate.of(2026, 12, 31)) // Future end date
                        .recurring(false)
                        .rollover(false)
                        .notes("Monthly grocery budget")
                        .createdAt(LocalDateTime.now())
                        .updatedAt(LocalDateTime.now())
                        .build();

        // Create test budget response
        testResponse =
                BudgetResponse.builder()
                        .id(1L)
                        .categoryId(1L)
                        .categoryName("Groceries")
                        .amount(new BigDecimal("500.00"))
                        .currency("USD")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 2, 1))
                        .endDate(LocalDate.of(2026, 2, 28))
                        .rollover(false)
                        .notes("Monthly grocery budget")
                        .createdAt(LocalDateTime.now())
                        .updatedAt(LocalDateTime.now())
                        .build();

        org.openfinance.testutil.DefaultCurrencyProviderMocks.stub(defaultCurrencyProvider);
    }

    // ========== CREATE BUDGET TESTS ==========

    @Test
    @DisplayName("Should create budget successfully")
    void shouldCreateBudget() {
        // Given
        Budget mappedBudget =
                Budget.builder()
                        .categoryId(1L)
                        .amount("500.00")
                        .currency("USD")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 2, 1))
                        .endDate(LocalDate.of(2026, 2, 28))
                        .rollover(false)
                        .notes("Monthly grocery budget")
                        .build();

        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetRepository.findByUserIdAndCategoryId(1L, 1L)).thenReturn(List.of());
        when(budgetMapper.toEntity(testRequest)).thenReturn(mappedBudget);
        when(budgetRepository.save(any(Budget.class))).thenReturn(testBudget);
        when(budgetMapper.toResponse(testBudget)).thenReturn(testResponse);

        // When
        BudgetResponse response = budgetService.createBudget(testRequest, 1L);

        // Then
        assertThat(response).isNotNull();
        assertThat(response.getId()).isEqualTo(1L);
        assertThat(response.getCategoryName()).isEqualTo("Groceries");
        assertThat(response.getAmount()).isEqualByComparingTo(new BigDecimal("500.00"));
        assertThat(response.getCurrency()).isEqualTo("USD");
        assertThat(response.getPeriod()).isEqualTo(BudgetPeriod.MONTHLY);

        verify(categoryRepository).findByIdAndUserId(1L, 1L);
        verify(budgetRepository).findByUserIdAndCategoryId(1L, 1L);
        verify(budgetRepository).save(any(Budget.class));
    }

    @Test
    @DisplayName("Should throw CategoryNotFoundException when category not found")
    void shouldThrowExceptionWhenCategoryNotFound() {
        // Given
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.empty());

        // When/Then
        assertThatThrownBy(() -> budgetService.createBudget(testRequest, 1L))
                .isInstanceOf(CategoryNotFoundException.class)
                .hasMessageContaining("Category not found with id: 1 for user: 1");

        verify(categoryRepository).findByIdAndUserId(1L, 1L);
        verify(budgetRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should throw exception when category belongs to different user")
    void shouldThrowExceptionWhenCategoryBelongsToDifferentUser() {
        // Given
        Category otherUserCategory =
                Category.builder()
                        .id(1L)
                        .userId(999L) // Different user
                        .name("Other User's Category")
                        .build();

        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.empty());

        // When/Then
        assertThatThrownBy(() -> budgetService.createBudget(testRequest, 1L))
                .isInstanceOf(CategoryNotFoundException.class);

        verify(categoryRepository).findByIdAndUserId(1L, 1L);
        verify(budgetRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should throw exception when duplicate budget exists")
    void shouldThrowExceptionWhenDuplicateBudgetExists() {
        // Given
        Budget existingBudget =
                Budget.builder()
                        .id(999L)
                        .userId(1L)
                        .categoryId(1L)
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 1, 1))
                        .endDate(LocalDate.of(2026, 12, 31))
                        .build();

        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetRepository.findByUserIdAndCategoryId(1L, 1L))
                .thenReturn(List.of(existingBudget));

        // When/Then
        assertThatThrownBy(() -> budgetService.createBudget(testRequest, 1L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Budget already exists");

        verify(categoryRepository).findByIdAndUserId(1L, 1L);
        verify(budgetRepository).findByUserIdAndCategoryId(1L, 1L);
        verify(budgetRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should allow same category with different period")
    void shouldAllowSameCategoryWithDifferentPeriod() {
        // Given
        BudgetRequest weeklyRequest =
                BudgetRequest.builder()
                        .categoryId(1L)
                        .amount(new BigDecimal("125.00"))
                        .currency("USD")
                        .period(BudgetPeriod.WEEKLY) // Different period
                        .startDate(LocalDate.of(2026, 2, 1))
                        .endDate(LocalDate.of(2026, 2, 7))
                        .rollover(false)
                        .build();

        Budget mappedBudget =
                Budget.builder()
                        .categoryId(1L)
                        .amount("125.00")
                        .currency("USD")
                        .period(BudgetPeriod.WEEKLY)
                        .startDate(LocalDate.of(2026, 2, 1))
                        .endDate(LocalDate.of(2026, 2, 7))
                        .rollover(false)
                        .build();

        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetRepository.findByUserIdAndCategoryId(1L, 1L))
                .thenReturn(List.of()); // No duplicate for WEEKLY
        when(budgetMapper.toEntity(weeklyRequest)).thenReturn(mappedBudget);
        when(budgetRepository.save(any(Budget.class))).thenReturn(testBudget);
        when(budgetMapper.toResponse(testBudget)).thenReturn(testResponse);

        // When
        BudgetResponse response = budgetService.createBudget(weeklyRequest, 1L);

        // Then
        assertThat(response).isNotNull();
        verify(budgetRepository).save(any(Budget.class));
    }

    // ========== UPDATE BUDGET TESTS ==========

    @Test
    @DisplayName("Should update budget successfully")
    void shouldUpdateBudget() {
        // Given
        BudgetRequest updateRequest =
                BudgetRequest.builder()
                        .categoryId(1L)
                        .amount(new BigDecimal("600.00")) // Updated amount
                        .currency("USD")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 2, 1))
                        .endDate(LocalDate.of(2026, 2, 28))
                        .rollover(true) // Changed to true
                        .notes("Updated notes")
                        .build();

        Budget updatedBudget =
                Budget.builder()
                        .id(1L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount("600.00")
                        .currency("USD")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 2, 1))
                        .endDate(LocalDate.of(2026, 2, 28))
                        .rollover(true)
                        .notes("Updated notes")
                        .build();

        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetRepository.findByUserIdAndCategoryId(1L, 1L))
                .thenReturn(List.of(testBudget)); // Same budget, not a duplicate
        doNothing().when(budgetMapper).updateEntityFromRequest(updateRequest, testBudget);
        when(budgetRepository.save(testBudget)).thenReturn(updatedBudget);
        when(budgetMapper.toResponse(updatedBudget)).thenReturn(testResponse);

        // When
        BudgetResponse response = budgetService.updateBudget(1L, updateRequest, 1L);

        // Then
        assertThat(response).isNotNull();
        verify(budgetRepository).findByIdAndUserId(1L, 1L);
        verify(categoryRepository).findByIdAndUserId(1L, 1L);
        verify(budgetMapper).updateEntityFromRequest(updateRequest, testBudget);
        verify(budgetRepository).save(testBudget);
    }

    @Test
    @DisplayName("Should throw BudgetNotFoundException when updating non-existent budget")
    void shouldThrowExceptionWhenUpdatingNonExistentBudget() {
        // Given
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.empty());

        // When/Then
        assertThatThrownBy(() -> budgetService.updateBudget(1L, testRequest, 1L))
                .isInstanceOf(BudgetNotFoundException.class)
                .hasMessageContaining("Budget not found with id: 1 for user: 1");

        verify(budgetRepository).findByIdAndUserId(1L, 1L);
        verify(budgetRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should throw exception when updating to duplicate category+period")
    void shouldThrowExceptionWhenUpdatingToDuplicateCategoryPeriod() {
        // Given
        Budget otherBudget =
                Budget.builder()
                        .id(999L) // Different ID
                        .userId(1L)
                        .categoryId(1L)
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 1, 1))
                        .endDate(LocalDate.of(2026, 12, 31))
                        .build();

        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetRepository.findByUserIdAndCategoryId(1L, 1L))
                .thenReturn(List.of(otherBudget)); // Different budget with same category+period

        // When/Then
        assertThatThrownBy(() -> budgetService.updateBudget(1L, testRequest, 1L))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Budget already exists");

        verify(budgetRepository, never()).save(any());
    }

    // ========== DELETE BUDGET TESTS ==========

    @Test
    @DisplayName("Should delete budget successfully")
    void shouldDeleteBudget() {
        // Given
        testBudget.setCategory(testCategory);
        when(budgetMapper.toResponse(testBudget)).thenReturn(testResponse);
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        doNothing().when(budgetRepository).delete(testBudget);

        // When
        budgetService.deleteBudget(1L, 1L);

        // Then
        verify(budgetRepository).findByIdAndUserId(1L, 1L);
        verify(budgetRepository).delete(testBudget);
    }

    @Test
    @DisplayName("Should throw BudgetNotFoundException when deleting non-existent budget")
    void shouldThrowExceptionWhenDeletingNonExistentBudget() {
        // Given
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.empty());

        // When/Then
        assertThatThrownBy(() -> budgetService.deleteBudget(1L, 1L))
                .isInstanceOf(BudgetNotFoundException.class)
                .hasMessageContaining("Budget not found with id: 1 for user: 1");

        verify(budgetRepository).findByIdAndUserId(1L, 1L);
        verify(budgetRepository, never()).delete(any());
    }

    // ========== GET BUDGET TESTS ==========

    @Test
    @DisplayName(
            "Unreadable amounts are unavailable in lists and cannot become edit or undo snapshots")
    void unreadableBudgetAmountNeverBecomesZero() {
        testBudget.setAmount("unreadable-amount");
        when(budgetRepository.findByUserId(1L)).thenReturn(List.of(testBudget));
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetMapper.toResponse(testBudget)).thenReturn(testResponse);

        assertThat(budgetService.getBudgetsByUser(1L))
                .singleElement()
                .extracting(BudgetResponse::getAmount)
                .isNull();
        assertThatThrownBy(() -> budgetService.getBudgetById(1L, 1L))
                .isInstanceOf(BudgetDataException.class)
                .hasMessageNotContaining("unreadable-amount");
        assertThatThrownBy(() -> budgetService.deleteBudget(1L, 1L))
                .isInstanceOf(BudgetDataException.class)
                .hasMessageNotContaining("unreadable-amount");
        verify(budgetRepository, never()).delete(any());
    }

    @Test
    @DisplayName("An absent or invalid allowance cannot be used for a budget total")
    void invalidAllowanceDoesNotDiscloseStoredData() {
        for (String value : Arrays.asList(null, "", " ", "sensitive-number")) {
            testBudget.setAmount(value);
            assertThatThrownBy(() -> BudgetSchedule.windows(testBudget))
                    .isInstanceOf(BudgetDataException.class)
                    .hasMessageNotContaining("sensitive-number");
        }
    }

    @Test
    @DisplayName("Should get budget by ID with decryption")
    void shouldGetBudgetById() {
        // Given
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetMapper.toResponse(testBudget)).thenReturn(testResponse);

        // When
        BudgetResponse response = budgetService.getBudgetById(1L, 1L);

        // Then
        assertThat(response).isNotNull();
        assertThat(response.getId()).isEqualTo(1L);
        assertThat(response.getCategoryName()).isEqualTo("Groceries");
        assertThat(response.getAmount()).isEqualByComparingTo(new BigDecimal("500.00"));

        verify(budgetRepository).findByIdAndUserId(1L, 1L);
        verify(categoryRepository).findByIdAndUserId(1L, 1L);
    }

    @Test
    @DisplayName("Should throw BudgetNotFoundException when getting non-existent budget")
    void shouldThrowExceptionWhenGettingNonExistentBudget() {
        // Given
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.empty());

        // When/Then
        assertThatThrownBy(() -> budgetService.getBudgetById(1L, 1L))
                .isInstanceOf(BudgetNotFoundException.class)
                .hasMessageContaining("Budget not found with id: 1 for user: 1");

        verify(budgetRepository).findByIdAndUserId(1L, 1L);
    }

    @Test
    @DisplayName("Should get all budgets for user")
    void shouldGetBudgetsByUser() {
        // Given
        Budget budget2 =
                Budget.builder()
                        .id(2L)
                        .userId(1L)
                        .categoryId(2L)
                        .amount("300.00")
                        .currency("EUR")
                        .period(BudgetPeriod.WEEKLY)
                        .build();

        Category category2 =
                Category.builder().id(2L).userId(1L).name("Entertainment").isSystem(true).build();

        when(budgetRepository.findByUserId(1L)).thenReturn(Arrays.asList(testBudget, budget2));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(categoryRepository.findByIdAndUserId(2L, 1L)).thenReturn(Optional.of(category2));
        when(budgetMapper.toResponse(any(Budget.class))).thenReturn(testResponse);

        // When
        List<BudgetResponse> responses = budgetService.getBudgetsByUser(1L);

        // Then
        assertThat(responses).hasSize(2);
        verify(budgetRepository).findByUserId(1L);
    }

    @Test
    @DisplayName("Should get budgets filtered by period")
    void shouldGetBudgetsByPeriod() {
        // Given
        when(budgetRepository.findByUserIdAndPeriod(1L, BudgetPeriod.MONTHLY))
                .thenReturn(List.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetMapper.toResponse(testBudget)).thenReturn(testResponse);

        // When
        List<BudgetResponse> responses = budgetService.getBudgetsByPeriod(1L, BudgetPeriod.MONTHLY);

        // Then
        assertThat(responses).hasSize(1);
        assertThat(responses.get(0).getPeriod()).isEqualTo(BudgetPeriod.MONTHLY);
        verify(budgetRepository).findByUserIdAndPeriod(1L, BudgetPeriod.MONTHLY);
    }

    @Test
    void shouldConvertParentAndSplitSpendingAtTheirTransactionDates() {
        testBudget.setCurrency("USD");
        LocalDate date = LocalDate.of(2026, 2, 10);
        Transaction transaction =
                Transaction.builder()
                        .id(1L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount(new BigDecimal("100"))
                        .currency("EUR")
                        .type(TransactionType.EXPENSE)
                        .date(date)
                        .build();
        TransactionSplit split =
                TransactionSplit.builder()
                        .id(2L)
                        .transactionId(3L)
                        .categoryId(1L)
                        .amount(new BigDecimal("25"))
                        .transaction(transaction)
                        .build();
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of(transaction));
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of(split));
        when(exchangeRateService.convert(new BigDecimal("100"), "EUR", "USD", date))
                .thenReturn(new BigDecimal("120"));
        when(exchangeRateService.convert(new BigDecimal("25"), "EUR", "USD", date))
                .thenReturn(new BigDecimal("30"));
        assertThat(budgetService.calculateBudgetProgress(1L, 1L).getSpent())
                .isEqualByComparingTo("150");
    }

    // ========== BUDGET PROGRESS TESTS ==========

    @Test
    @DisplayName("Should calculate budget progress - ON_TRACK status")
    void shouldCalculateBudgetProgress_OnTrack() {
        // Given - 50% spent (250 out of 500)
        Transaction transaction1 =
                Transaction.builder()
                        .id(1L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount(new BigDecimal("150.00"))
                        .type(TransactionType.EXPENSE)
                        .date(LocalDate.of(2026, 2, 10))
                        .build();

        Transaction transaction2 =
                Transaction.builder()
                        .id(2L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount(new BigDecimal("100.00"))
                        .type(TransactionType.EXPENSE)
                        .date(LocalDate.of(2026, 2, 15))
                        .build();

        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(Arrays.asList(transaction1, transaction2));
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of());

        // When
        BudgetProgressResponse progress;
        try (ReportingClock.Scope ignored = ReportingClock.use(BUDGET_CLOCK)) {
            progress = budgetService.calculateBudgetProgress(1L, 1L);
        }

        // Then
        assertThat(progress).isNotNull();
        assertThat(progress.getBudgetId()).isEqualTo(1L);
        assertThat(progress.getCategoryName()).isEqualTo("Groceries");
        assertThat(progress.getBudgeted()).isEqualByComparingTo(new BigDecimal("500.00"));
        assertThat(progress.getSpent()).isEqualByComparingTo(new BigDecimal("250.00"));
        assertThat(progress.getRemaining()).isEqualByComparingTo(new BigDecimal("250.00"));
        assertThat(progress.getPercentageSpent()).isEqualByComparingTo(new BigDecimal("50.00"));
        assertThat(progress.getStatus()).isEqualTo("ON_TRACK");
        assertThat(progress.getDaysRemaining()).isEqualTo(30);

        verify(transactionRepository)
                .findByCategoryIdInAndDateRange(anyList(), any(), any(), anyLong());
    }

    @Test
    @DisplayName("Should calculate budget progress - WARNING status")
    void shouldCalculateBudgetProgress_Warning() {
        // Given - 80% spent (400 out of 500)
        Transaction transaction =
                Transaction.builder()
                        .id(1L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount(new BigDecimal("400.00"))
                        .type(TransactionType.EXPENSE)
                        .date(LocalDate.of(2026, 2, 10))
                        .build();

        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of(transaction));
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of());

        // When
        BudgetProgressResponse progress = budgetService.calculateBudgetProgress(1L, 1L);

        // Then
        assertThat(progress.getSpent()).isEqualByComparingTo(new BigDecimal("400.00"));
        assertThat(progress.getRemaining()).isEqualByComparingTo(new BigDecimal("100.00"));
        assertThat(progress.getPercentageSpent()).isEqualByComparingTo(new BigDecimal("80.00"));
        assertThat(progress.getStatus()).isEqualTo("WARNING");
    }

    @Test
    @DisplayName("Should calculate budget progress - EXCEEDED status")
    void shouldCalculateBudgetProgress_Exceeded() {
        // Given - 120% spent (600 out of 500)
        Transaction transaction =
                Transaction.builder()
                        .id(1L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount(new BigDecimal("600.00"))
                        .type(TransactionType.EXPENSE)
                        .date(LocalDate.of(2026, 2, 10))
                        .build();

        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of(transaction));
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of());

        // When
        BudgetProgressResponse progress = budgetService.calculateBudgetProgress(1L, 1L);

        // Then
        assertThat(progress.getSpent()).isEqualByComparingTo(new BigDecimal("600.00"));
        assertThat(progress.getRemaining()).isEqualByComparingTo(new BigDecimal("-100.00"));
        assertThat(progress.getPercentageSpent()).isEqualByComparingTo(new BigDecimal("120.00"));
        assertThat(progress.getStatus()).isEqualTo("EXCEEDED");
    }

    @Test
    @DisplayName("Should calculate budget progress with no transactions")
    void shouldCalculateBudgetProgress_NoTransactions() {
        // Given
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of());
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of());

        // When
        BudgetProgressResponse progress = budgetService.calculateBudgetProgress(1L, 1L);

        // Then
        assertThat(progress.getSpent()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(progress.getRemaining()).isEqualByComparingTo(new BigDecimal("500.00"));
        assertThat(progress.getPercentageSpent()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(progress.getStatus()).isEqualTo("ON_TRACK");
    }

    // ========== BUDGET SUMMARY TESTS ==========

    @Test
    @DisplayName("Should get budget summary with aggregated statistics")
    void shouldGetBudgetSummary() {
        // Given
        Budget budget2 =
                Budget.builder()
                        .id(2L)
                        .userId(1L)
                        .categoryId(2L)
                        .amount("200.00")
                        .currency("USD")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 2, 1))
                        .endDate(LocalDate.of(2026, 2, 28))
                        .build();

        Category category2 = Category.builder().id(2L).userId(1L).name("Entertainment").build();

        Transaction transaction1 =
                Transaction.builder()
                        .categoryId(1L)
                        .amount(new BigDecimal("250.00"))
                        .type(TransactionType.EXPENSE)
                        .build();

        Transaction transaction2 =
                Transaction.builder()
                        .categoryId(2L)
                        .amount(new BigDecimal("50.00"))
                        .type(TransactionType.EXPENSE)
                        .build();

        when(budgetRepository.findByUserIdAndPeriod(1L, BudgetPeriod.MONTHLY))
                .thenReturn(Arrays.asList(testBudget, budget2));
        // Mock calls from calculateBudgetProgress for each budget
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(budgetRepository.findByIdAndUserId(2L, 1L)).thenReturn(Optional.of(budget2));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(categoryRepository.findByIdAndUserId(2L, 1L)).thenReturn(Optional.of(category2));
        when(transactionRepository.findByCategoryIdInAndDateRange(anyList(), any(), any(), eq(1L)))
                .thenAnswer(
                        inv -> {
                            List<Long> ids = inv.getArgument(0);
                            if (ids.contains(1L)) return List.of(transaction1);
                            if (ids.contains(2L)) return List.of(transaction2);
                            return List.of();
                        });
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of());

        // When
        BudgetSummaryResponse summary;
        try (ReportingClock.Scope ignored = ReportingClock.use(BUDGET_CLOCK)) {
            summary = budgetService.getBudgetSummary(1L, BudgetPeriod.MONTHLY);
        }

        // Then
        assertThat(summary).isNotNull();
        assertThat(summary.getPeriod()).isEqualTo(BudgetPeriod.MONTHLY);
        assertThat(summary.getTotalBudgets()).isEqualTo(2);
        assertThat(summary.getActiveBudgets()).isEqualTo(1);
        assertThat(summary.getTotalBudgeted())
                .isEqualByComparingTo(new BigDecimal("700.00")); // 500 + 200
        assertThat(summary.getTotalSpent())
                .isEqualByComparingTo(new BigDecimal("300.00")); // 250 + 50
        assertThat(summary.getTotalRemaining())
                .isEqualByComparingTo(new BigDecimal("400.00")); // 700 - 300
        assertThat(summary.getAverageSpentPercentage())
                .isEqualByComparingTo(new BigDecimal("37.50")); // (50% +
        // 25%) /
        // 2 =
        // 37.5%
        assertThat(summary.getBudgets()).hasSize(2);
        assertThat(summary.getCurrency()).isEqualTo("USD");

        verify(budgetRepository).findByUserIdAndPeriod(1L, BudgetPeriod.MONTHLY);
    }

    @Test
    @DisplayName("Should get budget summary with empty budgets")
    void shouldGetBudgetSummary_EmptyBudgets() {
        // Given
        when(budgetRepository.findByUserIdAndPeriod(1L, BudgetPeriod.MONTHLY))
                .thenReturn(List.of());

        // When
        BudgetSummaryResponse summary = budgetService.getBudgetSummary(1L, BudgetPeriod.MONTHLY);

        // Then
        assertThat(summary).isNotNull();
        assertThat(summary.getTotalBudgets()).isEqualTo(0);
        assertThat(summary.getActiveBudgets()).isEqualTo(0);
        assertThat(summary.getTotalBudgeted()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(summary.getTotalSpent()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(summary.getTotalRemaining()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(summary.getAverageSpentPercentage()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(summary.getBudgets()).isEmpty();
        assertThat(summary.getCurrency()).isEqualTo("USD");
    }

    // ========== BUDGET HISTORY TESTS ==========

    @Test
    @DisplayName("Should get budget history successfully")
    void shouldGetBudgetHistorySuccessfully() {
        // Given
        Transaction transaction1 =
                Transaction.builder()
                        .id(1L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount(new BigDecimal("350.25"))
                        .type(TransactionType.EXPENSE)
                        .date(LocalDate.of(2026, 2, 10))
                        .build();

        Transaction transaction2 =
                Transaction.builder()
                        .id(2L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount(new BigDecimal("450.00"))
                        .type(TransactionType.EXPENSE)
                        .date(LocalDate.of(2026, 3, 15))
                        .build();

        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));

        when(transactionRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of(transaction1, transaction2));
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of());

        // When
        BudgetHistoryResponse history = budgetService.getBudgetHistory(1L, 1L);

        // Then
        assertThat(history).isNotNull();
        assertThat(history.getBudgetId()).isEqualTo(1L);
        assertThat(history.getCategoryName()).isEqualTo("Groceries");
        assertThat(history.getAmount()).isEqualByComparingTo(new BigDecimal("500.00"));
        assertThat(history.getCurrency()).isEqualTo("USD");
        assertThat(history.getPeriod()).isEqualTo(BudgetPeriod.MONTHLY);
        assertThat(history.getStartDate()).isEqualTo(LocalDate.of(2026, 1, 1));
        assertThat(history.getEndDate()).isEqualTo(LocalDate.of(2026, 12, 31));

        assertThat(history.getHistory()).hasSize(1);
        BudgetHistoryEntry entry = history.getHistory().getFirst();
        assertThat(entry.getPeriodStart()).isEqualTo(testBudget.getStartDate());
        assertThat(entry.getPeriodEnd()).isEqualTo(testBudget.getEndDate());
        assertThat(entry.getBudgeted()).isEqualByComparingTo("500.00");
        assertThat(entry.getSpent()).isEqualByComparingTo("800.25");
        assertThat(entry.getRemaining()).isEqualByComparingTo("-300.25");
        assertThat(entry.getStatus()).isEqualTo("EXCEEDED");
        assertThat(history.getTotalSpent()).isEqualByComparingTo("800.25");
        assertThat(history.getTotalBudgeted()).isEqualByComparingTo("500.00");
        verify(transactionRepository)
                .findByCategoryIdInAndDateRange(
                        List.of(1L),
                        testBudget.getStartDate(),
                        testBudget.getEndDate().isAfter(ReportingClock.today())
                                ? ReportingClock.today()
                                : testBudget.getEndDate(),
                        1L);
    }

    @Test
    @DisplayName("Should throw BudgetNotFoundException when budget not found for history")
    void shouldThrowBudgetNotFoundExceptionForHistory() {
        // Given
        when(budgetRepository.findByIdAndUserId(999L, 1L)).thenReturn(Optional.empty());

        // When/Then
        assertThatThrownBy(() -> budgetService.getBudgetHistory(999L, 1L))
                .isInstanceOf(BudgetNotFoundException.class)
                .hasMessageContaining("Budget not found with id: 999 for user: 1");

        verify(budgetRepository).findByIdAndUserId(999L, 1L);
        verifyNoInteractions(categoryRepository);
        verifyNoInteractions(transactionRepository);
    }

    @Test
    @DisplayName("Should throw CategoryNotFoundException when category not found for history")
    void shouldThrowCategoryNotFoundExceptionForHistory() {
        // Given
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.empty());

        // When/Then
        assertThatThrownBy(() -> budgetService.getBudgetHistory(1L, 1L))
                .isInstanceOf(CategoryNotFoundException.class);

        verify(budgetRepository).findByIdAndUserId(1L, 1L);
        verify(categoryRepository).findByIdAndUserId(1L, 1L);
        verifyNoInteractions(transactionRepository);
    }

    @Test
    @DisplayName("Should throw IllegalArgumentException for null budgetId")
    void shouldThrowIllegalArgumentExceptionForNullBudgetId() {
        // When/Then
        assertThatThrownBy(() -> budgetService.getBudgetHistory(null, 1L))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Budget ID cannot be null");

        verifyNoInteractions(budgetRepository);
    }

    @Test
    @DisplayName("Should throw IllegalArgumentException for null userId")
    void shouldThrowIllegalArgumentExceptionForNullUserId() {
        // When/Then
        assertThatThrownBy(() -> budgetService.getBudgetHistory(1L, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("User ID cannot be null");

        verifyNoInteractions(budgetRepository);
    }

    @Test
    @DisplayName("Should throw IllegalArgumentException for null encryptionKey")
    void shouldThrowIllegalArgumentExceptionForNullEncryptionKey() {
        // This test is no longer needed - encryption key is resolved internally
    }

    @Test
    @DisplayName("Should handle budget history with no transactions")
    void shouldHandleBudgetHistoryWithNoTransactions() {
        // Given
        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of()); // No transactions

        // When
        BudgetHistoryResponse history = budgetService.getBudgetHistory(1L, 1L);

        // Then
        assertThat(history.getHistory()).hasSize(1); // One allowance for the whole dated record.
        BudgetHistoryEntry entry = history.getHistory().get(0);
        assertThat(entry.getSpent()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(entry.getRemaining()).isEqualByComparingTo(new BigDecimal("500.00"));
        assertThat(entry.getPercentageSpent()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(entry.getStatus()).isEqualTo("ON_TRACK");

        assertThat(history.getTotalSpent()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(history.getTotalBudgeted()).isEqualByComparingTo(new BigDecimal("500.00"));
    }

    @Test
    @DisplayName("Should handle budget history with over-spending")
    void shouldHandleBudgetHistoryWithOverSpending() {
        // Given - spent more than budgeted
        Transaction transaction =
                Transaction.builder()
                        .id(1L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount(new BigDecimal("600.00")) // Over budget
                        .type(TransactionType.EXPENSE)
                        .date(LocalDate.of(2026, 2, 10))
                        .build();

        when(budgetRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testBudget));
        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of(transaction));
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        anyList(), any(), any(), anyLong()))
                .thenReturn(List.of());

        // When
        BudgetHistoryResponse history = budgetService.getBudgetHistory(1L, 1L);

        // Then
        BudgetHistoryEntry entry = history.getHistory().get(0);
        assertThat(entry.getSpent()).isEqualByComparingTo(new BigDecimal("600.00"));
        assertThat(entry.getRemaining())
                .isEqualByComparingTo(new BigDecimal("-100.00")); // Negative remaining
        assertThat(entry.getPercentageSpent()).isEqualByComparingTo(new BigDecimal("120.00"));
        assertThat(entry.getStatus()).isEqualTo("EXCEEDED");
    }

    @Test
    @DisplayName("Should create budget with JPY currency (zero decimal)")
    void shouldCreateBudgetWithJpyCurrency() {
        // Given
        BudgetRequest jpyRequest =
                BudgetRequest.builder()
                        .categoryId(1L)
                        .amount(new BigDecimal("100000"))
                        .currency("JPY")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 3, 1))
                        .endDate(LocalDate.of(2026, 3, 31))
                        .rollover(false)
                        .notes("March budget in JPY")
                        .build();

        Budget jpyMapped =
                Budget.builder()
                        .categoryId(1L)
                        .amount("100000")
                        .currency("JPY")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 3, 1))
                        .endDate(LocalDate.of(2026, 3, 31))
                        .rollover(false)
                        .build();

        Budget jpyBudget =
                Budget.builder()
                        .id(10L)
                        .userId(1L)
                        .categoryId(1L)
                        .amount("100000")
                        .currency("JPY")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 3, 1))
                        .endDate(LocalDate.of(2026, 3, 31))
                        .rollover(false)
                        .notes("March budget in JPY")
                        .createdAt(LocalDateTime.now())
                        .updatedAt(LocalDateTime.now())
                        .build();

        BudgetResponse jpyResponse =
                BudgetResponse.builder()
                        .id(10L)
                        .categoryId(1L)
                        .categoryName("Groceries")
                        .amount(new BigDecimal("100000"))
                        .currency("JPY")
                        .period(BudgetPeriod.MONTHLY)
                        .startDate(LocalDate.of(2026, 3, 1))
                        .endDate(LocalDate.of(2026, 3, 31))
                        .rollover(false)
                        .notes("March budget in JPY")
                        .build();

        when(categoryRepository.findByIdAndUserId(1L, 1L)).thenReturn(Optional.of(testCategory));
        when(budgetRepository.findByUserIdAndCategoryId(1L, 1L)).thenReturn(List.of());
        when(budgetMapper.toEntity(jpyRequest)).thenReturn(jpyMapped);
        when(budgetRepository.save(any(Budget.class))).thenReturn(jpyBudget);
        when(budgetMapper.toResponse(jpyBudget)).thenReturn(jpyResponse);

        // When
        BudgetResponse response = budgetService.createBudget(jpyRequest, 1L);

        // Then
        assertThat(response).isNotNull();
        assertThat(response.getCurrency()).isEqualTo("JPY");
        assertThat(response.getAmount()).isEqualByComparingTo(new BigDecimal("100000"));
    }

    @Test
    void convertsSummaryRowsBeforeAggregatingAndRejectsMissingRates() {
        BudgetService service = org.mockito.Mockito.spy(budgetService);
        Budget foreign =
                Budget.builder()
                        .id(2L)
                        .userId(1L)
                        .currency("USD")
                        .startDate(testBudget.getStartDate())
                        .endDate(testBudget.getEndDate())
                        .build();
        when(defaultCurrencyProvider.resolveForUser(1L)).thenReturn("EUR");
        when(budgetRepository.findByUserIdAndPeriod(1L, BudgetPeriod.MONTHLY))
                .thenReturn(List.of(testBudget, foreign));
        org.mockito.Mockito.doReturn(
                        BudgetProgressResponse.builder()
                                .currency("EUR")
                                .budgeted(new BigDecimal("1470"))
                                .spent(new BigDecimal("485"))
                                .remaining(new BigDecimal("985"))
                                .percentageSpent(BigDecimal.ZERO)
                                .build())
                .when(service)
                .calculateBudgetProgress(1L, 1L);
        org.mockito.Mockito.doAnswer(
                        inv ->
                                BudgetProgressResponse.builder()
                                        .currency("USD")
                                        .budgeted(new BigDecimal("100"))
                                        .spent(new BigDecimal("100"))
                                        .remaining(BigDecimal.ZERO)
                                        .percentageSpent(new BigDecimal("100"))
                                        .build())
                .when(service)
                .calculateBudgetProgress(2L, 1L);
        when(exchangeRateService.convert(
                        new BigDecimal("100"), "USD", "EUR", ReportingClock.today()))
                .thenReturn(new BigDecimal("80"));
        BudgetSummaryResponse summary = service.getBudgetSummary(1L, BudgetPeriod.MONTHLY);
        assertThat(summary.getCurrency()).isEqualTo("EUR");
        assertThat(summary.getTotalBudgeted()).isEqualByComparingTo("1550");
        assertThat(summary.getTotalSpent()).isEqualByComparingTo("565");
        assertThat(summary.getBudgets())
                .allSatisfy(row -> assertThat(row.getCurrency()).isEqualTo("EUR"));
        when(exchangeRateService.convert(
                        new BigDecimal("100"), "USD", "EUR", ReportingClock.today()))
                .thenThrow(new IllegalStateException("Missing rate"));
        assertThatThrownBy(() -> service.getBudgetSummary(1L, BudgetPeriod.MONTHLY))
                .isInstanceOf(IllegalStateException.class);
    }
}
