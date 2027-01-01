package org.openfinance.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.*;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Arrays;
import java.util.Collections;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Nested;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.ArgumentCaptor;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.RecurringTransactionCounts;
import org.openfinance.dto.RecurringTransactionRequest;
import org.openfinance.dto.RecurringTransactionResponse;
import org.openfinance.entity.*;
import org.openfinance.exception.AccountNotFoundException;
import org.openfinance.exception.CategoryNotFoundException;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.exception.RecurringTransactionNotFoundException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.RecurringTransactionRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.util.ReportingClock;

/**
 * Unit tests for RecurringTransactionService.
 *
 * <p>Tests cover:
 *
 * <ul>
 *   <li>CRUD operations (create, read, update, delete)
 *   <li>CRITICAL: processRecurringTransactions() - batch processing with error handling
 *   <li>Pause/resume recurring transactions
 *   <li>Validation and authorization
 *   <li>Encryption/decryption of description and notes
 * </ul>
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("RecurringTransactionService Unit Tests")
class RecurringTransactionServiceTest {

    @Mock private org.openfinance.service.UserReportingClock userReportingClock;

    @Mock private OperationHistoryService operationHistoryService;

    @Mock private RecurringTransactionRepository recurringTransactionRepository;

    @Mock private AccountRepository accountRepository;

    @Mock private CategoryRepository categoryRepository;

    @Mock private EncryptionService encryptionService;

    @Mock private TransactionService transactionService;

    @Mock private RecurringOccurrenceService occurrenceService;

    @Mock private CurrencyRepository currencyRepository;

    @Mock private SearchTokenService searchTokenService;

    @InjectMocks private RecurringTransactionService recurringTransactionService;

    private User testUser;
    private Account testAccount;
    private Account testToAccount;
    private Category testExpenseCategory;
    private Category testIncomeCategory;
    private RecurringTransaction testRecurringTransaction;
    private RecurringTransactionRequest testRequest;
    private ReportingClock.Scope calendar;

    @Test
    @DisplayName(
            "Status totals respect filters, exclude ended schedules from due and avoid label lookups")
    void countsAcrossSchedules() {
        testRecurringTransaction.setNextOccurrence(LocalDate.of(2000, 1, 1));
        testRecurringTransaction.setEndDate(null);
        testRecurringTransaction.setIsActive(true);
        RecurringTransaction paused =
                RecurringTransaction.builder().isActive(false).payee("Rent").build();
        RecurringTransaction ended =
                RecurringTransaction.builder()
                        .isActive(true)
                        .notes("Rent")
                        .endDate(LocalDate.of(2001, 1, 1))
                        .nextOccurrence(LocalDate.of(2000, 1, 1))
                        .build();
        RecurringTransaction other =
                RecurringTransaction.builder().isActive(false).description("Bills").build();
        when(recurringTransactionRepository.findByUserIdWithFilters(
                        1L, TransactionType.EXPENSE, null, null, 100L))
                .thenReturn(List.of(testRecurringTransaction, paused, ended, other));
        assertThat(
                        recurringTransactionService.getCounts(
                                1L, TransactionType.EXPENSE, null, null, 100L, "rent", false))
                .isEqualTo(new RecurringTransactionCounts(1, 1, 1, 1));
        assertThat(
                        recurringTransactionService.getCounts(
                                1L, TransactionType.EXPENSE, null, null, 100L, "^Bills$", true))
                .isEqualTo(new RecurringTransactionCounts(0, 1, 0, 0));
        assertThat(
                        recurringTransactionService.getCounts(
                                1L, TransactionType.EXPENSE, null, null, 100L, "no matches", false))
                .isEqualTo(new RecurringTransactionCounts(0, 0, 0, 0));
        verifyNoInteractions(accountRepository, categoryRepository);
    }

    @BeforeEach
    void setUp() {
        // The monthly test schedule starts on this day and ends in December 2026.
        calendar =
                ReportingClock.use(
                        Clock.fixed(Instant.parse("2026-03-01T12:00:00Z"), ZoneOffset.UTC));
        // Create test user
        testUser = User.builder().id(1L).username("testuser").email("test@example.com").build();

        // Create test accounts
        testAccount =
                Account.builder()
                        .id(100L)
                        .userId(1L)
                        .name("Checking")
                        .type(AccountType.CHECKING)
                        .currency("USD")
                        .build();

        testToAccount =
                Account.builder()
                        .id(200L)
                        .userId(1L)
                        .name("Savings")
                        .type(AccountType.SAVINGS)
                        .currency("USD")
                        .build();

        // Create test categories
        testExpenseCategory =
                Category.builder()
                        .id(50L)
                        .userId(1L)
                        .name("Rent")
                        .icon("home")
                        .color("#FF5733")
                        .isSystem(false)
                        .build();

        testIncomeCategory =
                Category.builder()
                        .id(60L)
                        .userId(1L)
                        .name("Salary")
                        .icon("dollar-sign")
                        .color("#28A745")
                        .isSystem(false)
                        .build();

        // Create test recurring transaction request
        testRequest =
                RecurringTransactionRequest.builder()
                        .accountId(100L)
                        .type(TransactionType.EXPENSE)
                        .amount(new BigDecimal("1500.00"))
                        .currency("USD")
                        .categoryId(50L)
                        .description("Monthly rent payment")
                        .notes("Due on the 1st")
                        .frequency(RecurringFrequency.MONTHLY)
                        .nextOccurrence(LocalDate.of(2026, 3, 1))
                        .endDate(LocalDate.of(2026, 12, 31))
                        .build();

        // Create test recurring transaction entity
        testRecurringTransaction =
                RecurringTransaction.builder()
                        .id(1L)
                        .userId(1L)
                        .accountId(100L)
                        .type(TransactionType.EXPENSE)
                        .amount(new BigDecimal("1500.00"))
                        .currency("USD")
                        .categoryId(50L)
                        .description("Monthly rent payment")
                        .notes("Due on the 1st")
                        .frequency(RecurringFrequency.MONTHLY)
                        .nextOccurrence(LocalDate.of(2026, 3, 1))
                        .endDate(LocalDate.of(2026, 12, 31))
                        .isActive(true)
                        .build();
    }

    @AfterEach
    void restoreCalendar() {
        calendar.close();
    }

    // ========== CREATE RECURRING TRANSACTION TESTS ==========

    @Nested
    @DisplayName("Create Recurring Transaction")
    class CreateRecurringTransactionTests {

        @Test
        @DisplayName("Should create recurring transaction successfully")
        void shouldCreateRecurringTransaction() {
            // Given
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));
            when(categoryRepository.findByIdAndUserId(50L, 1L))
                    .thenReturn(Optional.of(testExpenseCategory));
            when(recurringTransactionRepository.save(any(RecurringTransaction.class)))
                    .thenReturn(testRecurringTransaction);

            // When
            RecurringTransactionResponse response =
                    recurringTransactionService.createRecurringTransaction(1L, testRequest);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getId()).isEqualTo(1L);
            assertThat(response.getDescription()).isEqualTo("Monthly rent payment");
            assertThat(response.getNotes()).isEqualTo("Due on the 1st");
            assertThat(response.getFrequency()).isEqualTo(RecurringFrequency.MONTHLY);
            assertThat(response.getIsActive()).isTrue();

            verify(accountRepository, atLeastOnce()).findByIdAndUserId(100L, 1L);
            verify(categoryRepository, atLeastOnce()).findByIdAndUserId(50L, 1L);
            verify(recurringTransactionRepository).save(any(RecurringTransaction.class));
        }

        @Test
        @DisplayName("Should throw AccountNotFoundException when account not found")
        void shouldThrowAccountNotFoundWhenAccountNotFound() {
            // Given
            when(accountRepository.findByIdAndUserId(100L, 1L)).thenReturn(Optional.empty());

            // When/Then
            assertThatThrownBy(
                            () ->
                                    recurringTransactionService.createRecurringTransaction(
                                            1L, testRequest))
                    .isInstanceOf(AccountNotFoundException.class);

            verify(accountRepository).findByIdAndUserId(100L, 1L);
            verify(recurringTransactionRepository, never()).save(any());
        }

        @Test
        @DisplayName("Should throw CategoryNotFoundException when category not found")
        void shouldThrowCategoryNotFoundWhenCategoryNotFound() {
            // Given
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));
            when(categoryRepository.findByIdAndUserId(50L, 1L)).thenReturn(Optional.empty());

            // When/Then
            assertThatThrownBy(
                            () ->
                                    recurringTransactionService.createRecurringTransaction(
                                            1L, testRequest))
                    .isInstanceOf(CategoryNotFoundException.class);

            verify(categoryRepository).findByIdAndUserId(50L, 1L);
            verify(recurringTransactionRepository, never()).save(any());
        }

        @Test
        @DisplayName("Recurring activity accepts any owned category")
        void shouldAcceptSharedCategory() {
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));
            when(categoryRepository.findByIdAndUserId(50L, 1L))
                    .thenReturn(Optional.of(testIncomeCategory));
            when(recurringTransactionRepository.save(any(RecurringTransaction.class)))
                    .thenReturn(testRecurringTransaction);
            assertThat(recurringTransactionService.createRecurringTransaction(1L, testRequest))
                    .isNotNull();
            verify(recurringTransactionRepository).save(any(RecurringTransaction.class));
        }

        @Test
        @DisplayName("Should throw InvalidTransactionException when TRANSFER missing toAccountId")
        void shouldThrowExceptionWhenTransferMissingDestination() {
            // Given
            RecurringTransactionRequest transferRequest =
                    RecurringTransactionRequest.builder()
                            .accountId(100L)
                            .type(TransactionType.TRANSFER)
                            .amount(new BigDecimal("500.00"))
                            .currency("USD")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .build();

            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When/Then
            assertThatThrownBy(
                            () ->
                                    recurringTransactionService.createRecurringTransaction(
                                            1L, transferRequest))
                    .isInstanceOf(InvalidTransactionException.class)
                    .hasMessageContaining("TRANSFER transactions must have a destination account");

            verify(recurringTransactionRepository, never()).save(any());
        }

        @Test
        @DisplayName(
                "Should throw InvalidTransactionException when TRANSFER has same source and destination")
        void shouldThrowExceptionWhenTransferSameAccounts() {
            // Given
            RecurringTransactionRequest transferRequest =
                    RecurringTransactionRequest.builder()
                            .accountId(100L)
                            .toAccountId(100L) // Same as accountId
                            .type(TransactionType.TRANSFER)
                            .amount(new BigDecimal("500.00"))
                            .currency("USD")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .build();

            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When/Then
            assertThatThrownBy(
                            () ->
                                    recurringTransactionService.createRecurringTransaction(
                                            1L, transferRequest))
                    .isInstanceOf(InvalidTransactionException.class)
                    .hasMessageContaining("Source and destination accounts must be different");

            verify(recurringTransactionRepository, never()).save(any());
        }

        @Test
        @DisplayName("Should throw InvalidTransactionException when TRANSFER has category")
        void shouldThrowExceptionWhenTransferHasCategory() {
            // Given
            RecurringTransactionRequest transferRequest =
                    RecurringTransactionRequest.builder()
                            .accountId(100L)
                            .toAccountId(200L)
                            .type(TransactionType.TRANSFER)
                            .amount(new BigDecimal("500.00"))
                            .currency("USD")
                            .categoryId(50L) // Should not have category
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .build();

            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When/Then
            assertThatThrownBy(
                            () ->
                                    recurringTransactionService.createRecurringTransaction(
                                            1L, transferRequest))
                    .isInstanceOf(InvalidTransactionException.class)
                    .hasMessageContaining("TRANSFER transactions should not have a category");

            verify(recurringTransactionRepository, never()).save(any());
        }

        @Test
        @DisplayName("Should throw InvalidTransactionException when endDate before nextOccurrence")
        void shouldThrowExceptionWhenEndDateBeforeNextOccurrence() {
            // Given
            RecurringTransactionRequest invalidRequest =
                    RecurringTransactionRequest.builder()
                            .accountId(100L)
                            .type(TransactionType.EXPENSE)
                            .amount(new BigDecimal("1500.00"))
                            .currency("USD")
                            .categoryId(50L)
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 12, 1))
                            .endDate(LocalDate.of(2026, 11, 1)) // Before nextOccurrence
                            .build();

            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));
            when(categoryRepository.findByIdAndUserId(50L, 1L))
                    .thenReturn(Optional.of(testExpenseCategory));

            // When/Then
            assertThatThrownBy(
                            () ->
                                    recurringTransactionService.createRecurringTransaction(
                                            1L, invalidRequest))
                    .isInstanceOf(InvalidTransactionException.class)
                    .hasMessageContaining("End date cannot be before next occurrence date");

            verify(recurringTransactionRepository, never()).save(any());
        }

        @Test
        @DisplayName("Should create TRANSFER recurring transaction successfully")
        void shouldCreateTransferRecurringTransaction() {
            // Given
            RecurringTransactionRequest transferRequest =
                    RecurringTransactionRequest.builder()
                            .accountId(100L)
                            .toAccountId(200L)
                            .type(TransactionType.TRANSFER)
                            .amount(new BigDecimal("500.00"))
                            .currency("USD")
                            .description("Monthly savings transfer")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .build();

            RecurringTransaction savedTransfer =
                    RecurringTransaction.builder()
                            .id(2L)
                            .userId(1L)
                            .accountId(100L)
                            .toAccountId(200L)
                            .type(TransactionType.TRANSFER)
                            .amount(new BigDecimal("500.00"))
                            .currency("USD")
                            .description("Monthly savings transfer")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .isActive(true)
                            .build();

            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));
            when(accountRepository.findByIdAndUserId(200L, 1L))
                    .thenReturn(Optional.of(testToAccount));
            when(recurringTransactionRepository.save(any(RecurringTransaction.class)))
                    .thenReturn(savedTransfer);

            // When
            RecurringTransactionResponse response =
                    recurringTransactionService.createRecurringTransaction(1L, transferRequest);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getId()).isEqualTo(2L);
            assertThat(response.getType()).isEqualTo(TransactionType.TRANSFER);
            assertThat(response.getToAccountId()).isEqualTo(200L);
            assertThat(response.getCategoryId()).isNull();

            verify(accountRepository, atLeastOnce()).findByIdAndUserId(100L, 1L);
            verify(accountRepository, atLeastOnce()).findByIdAndUserId(200L, 1L);
            verify(recurringTransactionRepository).save(any(RecurringTransaction.class));
        }

        @Test
        @DisplayName(
                "BUG-REC-001: Should successfully create recurring transaction with long description (>16 chars)")
        void shouldCreateRecurringTransactionWithLongDescription() {
            // Given - Test descriptions of various lengths to verify encryption works
            // correctly
            String shortDescription = "Test"; // 4 chars
            String mediumDescription = "Monthly Bill"; // 12 chars
            String longDescription = "Monthly Rent Payment"; // 20 chars - previously failed
            String veryLongDescription =
                    "This is a very long recurring transaction description that should still work correctly with encryption"; // 104
            // chars

            // Test with 20-character description (the bug threshold)
            RecurringTransactionRequest longDescRequest =
                    RecurringTransactionRequest.builder()
                            .accountId(100L)
                            .type(TransactionType.EXPENSE)
                            .amount(new BigDecimal("1500.00"))
                            .currency("USD")
                            .categoryId(50L)
                            .description(longDescription)
                            .notes("Additional notes for this recurring payment")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .build();

            RecurringTransaction savedRecurring =
                    RecurringTransaction.builder()
                            .id(3L)
                            .userId(1L)
                            .accountId(100L)
                            .type(TransactionType.EXPENSE)
                            .amount(new BigDecimal("1500.00"))
                            .currency("USD")
                            .categoryId(50L)
                            .description(longDescription)
                            .notes("Additional notes for this recurring payment")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .isActive(true)
                            .build();

            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));
            when(categoryRepository.findByIdAndUserId(50L, 1L))
                    .thenReturn(Optional.of(testExpenseCategory));
            when(recurringTransactionRepository.save(any(RecurringTransaction.class)))
                    .thenReturn(savedRecurring);

            // When
            RecurringTransactionResponse response =
                    recurringTransactionService.createRecurringTransaction(1L, longDescRequest);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getId()).isEqualTo(3L);
            assertThat(response.getDescription()).isEqualTo(longDescription);
            assertThat(response.getDescription().length()).isEqualTo(20); // Verify length
            assertThat(response.getNotes())
                    .isEqualTo("Additional notes for this recurring payment");
            assertThat(response.getFrequency()).isEqualTo(RecurringFrequency.MONTHLY);
            assertThat(response.getIsActive()).isTrue();

            verify(recurringTransactionRepository).save(any(RecurringTransaction.class));

            // The service now passes plain text to the entity and relies on the JPA
            // converter to encrypt at persistence time.
            ArgumentCaptor<RecurringTransaction> captor =
                    ArgumentCaptor.forClass(RecurringTransaction.class);
            verify(recurringTransactionRepository).save(captor.capture());
            RecurringTransaction savedEntity = captor.getValue();
            assertThat(savedEntity.getDescription()).isEqualTo(longDescription);
        }
    }

    // ========== UPDATE RECURRING TRANSACTION TESTS ==========

    @Nested
    @DisplayName("Update Recurring Transaction")
    class UpdateRecurringTransactionTests {

        @Test
        @DisplayName("Should update recurring transaction successfully")
        void shouldUpdateRecurringTransaction() {
            // Given
            RecurringTransactionRequest updateRequest =
                    RecurringTransactionRequest.builder()
                            .accountId(100L)
                            .type(TransactionType.EXPENSE)
                            .amount(new BigDecimal("1600.00")) // Updated amount
                            .currency("USD")
                            .categoryId(50L)
                            .description("Updated rent payment")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .endDate(LocalDate.of(2026, 12, 31))
                            .build();

            RecurringTransaction updatedEntity =
                    RecurringTransaction.builder()
                            .id(1L)
                            .userId(1L)
                            .accountId(100L)
                            .type(TransactionType.EXPENSE)
                            .amount(new BigDecimal("1600.00"))
                            .currency("USD")
                            .categoryId(50L)
                            .description("Updated rent payment")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 1))
                            .endDate(LocalDate.of(2026, 12, 31))
                            .isActive(true)
                            .build();

            when(recurringTransactionRepository.findByIdAndUserId(1L, 1L))
                    .thenReturn(Optional.of(testRecurringTransaction));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));
            when(categoryRepository.findByIdAndUserId(50L, 1L))
                    .thenReturn(Optional.of(testExpenseCategory));
            when(recurringTransactionRepository.save(any(RecurringTransaction.class)))
                    .thenReturn(updatedEntity);

            // When
            RecurringTransactionResponse response =
                    recurringTransactionService.updateRecurringTransaction(1L, 1L, updateRequest);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getId()).isEqualTo(1L);
            assertThat(response.getAmount()).isEqualByComparingTo(new BigDecimal("1600.00"));
            assertThat(response.getDescription()).isEqualTo("Updated rent payment");

            verify(recurringTransactionRepository).findByIdAndUserId(1L, 1L);
            verify(recurringTransactionRepository).save(any(RecurringTransaction.class));
        }

        @Test
        @DisplayName("Should throw RecurringTransactionNotFoundException when not found")
        void shouldThrowNotFoundExceptionWhenUpdatingNonExistent() {
            // Given
            when(recurringTransactionRepository.findByIdAndUserId(999L, 1L))
                    .thenReturn(Optional.empty());

            // When/Then
            assertThatThrownBy(
                            () ->
                                    recurringTransactionService.updateRecurringTransaction(
                                            999L, 1L, testRequest))
                    .isInstanceOf(RecurringTransactionNotFoundException.class);

            verify(recurringTransactionRepository).findByIdAndUserId(999L, 1L);
            verify(recurringTransactionRepository, never()).save(any());
        }

        @Test
        @DisplayName(
                "Should throw RecurringTransactionNotFoundException when updating another user's transaction")
        void shouldThrowNotFoundExceptionWhenUpdatingOtherUsersTransaction() {
            // Given
            when(recurringTransactionRepository.findByIdAndUserId(1L, 999L))
                    .thenReturn(Optional.empty());

            // When/Then
            assertThatThrownBy(
                            () ->
                                    recurringTransactionService.updateRecurringTransaction(
                                            1L, 999L, testRequest))
                    .isInstanceOf(RecurringTransactionNotFoundException.class);

            verify(recurringTransactionRepository).findByIdAndUserId(1L, 999L);
            verify(recurringTransactionRepository, never()).save(any());
        }
    }

    // ========== DELETE RECURRING TRANSACTION TESTS ==========

    @Nested
    @DisplayName("Delete Recurring Transaction")
    class DeleteRecurringTransactionTests {

        @Test
        @DisplayName("Should delete recurring transaction successfully")
        void shouldDeleteRecurringTransaction() {
            // Given
            when(recurringTransactionRepository.existsByIdAndUserId(1L, 1L)).thenReturn(true);

            // When
            recurringTransactionService.deleteRecurringTransaction(1L, 1L);

            // Then
            verify(recurringTransactionRepository).existsByIdAndUserId(1L, 1L);
            verify(recurringTransactionRepository).deleteByIdAndUserId(1L, 1L);
            verify(searchTokenService).removeEntity("RECURRING_TRANSACTION", 1L);
        }

        @Test
        @DisplayName("Should throw RecurringTransactionNotFoundException when not found")
        void shouldThrowNotFoundExceptionWhenDeletingNonExistent() {
            // Given
            when(recurringTransactionRepository.existsByIdAndUserId(999L, 1L)).thenReturn(false);

            // When/Then
            assertThatThrownBy(
                            () -> recurringTransactionService.deleteRecurringTransaction(999L, 1L))
                    .isInstanceOf(RecurringTransactionNotFoundException.class);

            verify(recurringTransactionRepository).existsByIdAndUserId(999L, 1L);
            verify(recurringTransactionRepository, never())
                    .deleteByIdAndUserId(anyLong(), anyLong());
        }

        @Test
        @DisplayName(
                "Should throw RecurringTransactionNotFoundException when deleting another user's transaction")
        void shouldThrowNotFoundExceptionWhenDeletingOtherUsersTransaction() {
            // Given
            when(recurringTransactionRepository.existsByIdAndUserId(1L, 999L)).thenReturn(false);

            // When/Then
            assertThatThrownBy(
                            () -> recurringTransactionService.deleteRecurringTransaction(1L, 999L))
                    .isInstanceOf(RecurringTransactionNotFoundException.class);

            verify(recurringTransactionRepository).existsByIdAndUserId(1L, 999L);
            verify(recurringTransactionRepository, never())
                    .deleteByIdAndUserId(anyLong(), anyLong());
        }
    }

    // ========== GET RECURRING TRANSACTION TESTS ==========

    @Nested
    @DisplayName("Get Recurring Transaction")
    class GetRecurringTransactionTests {

        @Test
        @DisplayName("Should get recurring transaction by ID successfully")
        void shouldGetRecurringTransactionById() {
            // Given
            when(recurringTransactionRepository.findByIdAndUserId(1L, 1L))
                    .thenReturn(Optional.of(testRecurringTransaction));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When
            RecurringTransactionResponse response =
                    recurringTransactionService.getRecurringTransactionById(1L, 1L);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getId()).isEqualTo(1L);
            assertThat(response.getDescription()).isEqualTo("Monthly rent payment");
            assertThat(response.getNotes()).isEqualTo("Due on the 1st");

            verify(recurringTransactionRepository).findByIdAndUserId(1L, 1L);
        }

        @Test
        @DisplayName("Should throw RecurringTransactionNotFoundException when not found")
        void shouldThrowNotFoundExceptionWhenGettingNonExistent() {
            // Given
            when(recurringTransactionRepository.findByIdAndUserId(999L, 1L))
                    .thenReturn(Optional.empty());

            // When/Then
            assertThatThrownBy(
                            () -> recurringTransactionService.getRecurringTransactionById(999L, 1L))
                    .isInstanceOf(RecurringTransactionNotFoundException.class);

            verify(recurringTransactionRepository).findByIdAndUserId(999L, 1L);
        }

        @Test
        @DisplayName("Should get all recurring transactions for user")
        void shouldGetAllRecurringTransactions() {
            // Given
            RecurringTransaction rt2 =
                    RecurringTransaction.builder()
                            .id(2L)
                            .userId(1L)
                            .accountId(100L)
                            .type(TransactionType.EXPENSE)
                            .amount(new BigDecimal("50.00"))
                            .currency("USD")
                            .categoryId(50L)
                            .description("Netflix subscription")
                            .frequency(RecurringFrequency.MONTHLY)
                            .nextOccurrence(LocalDate.of(2026, 3, 15))
                            .isActive(true)
                            .build();

            when(recurringTransactionRepository.findByUserId(1L))
                    .thenReturn(Arrays.asList(testRecurringTransaction, rt2));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When
            List<RecurringTransactionResponse> responses =
                    recurringTransactionService.getAllRecurringTransactions(1L);

            // Then
            assertThat(responses).hasSize(2);
            assertThat(responses.get(0).getId()).isEqualTo(1L);
            assertThat(responses.get(1).getId()).isEqualTo(2L);

            verify(recurringTransactionRepository).findByUserId(1L);
        }

        @Test
        @DisplayName("Should get only active recurring transactions")
        void shouldGetActiveRecurringTransactions() {
            // Given
            when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                    .thenReturn(Collections.singletonList(testRecurringTransaction));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When
            List<RecurringTransactionResponse> responses =
                    recurringTransactionService.getActiveRecurringTransactions(1L);

            // Then
            assertThat(responses).hasSize(1);
            assertThat(responses.get(0).getId()).isEqualTo(1L);
            assertThat(responses.get(0).getIsActive()).isTrue();

            verify(recurringTransactionRepository).findByUserIdAndIsActive(1L);
        }

        @Test
        @DisplayName("Should get due recurring transactions")
        void shouldGetDueRecurringTransactions() {
            // Given
            when(recurringTransactionRepository.findDueRecurringTransactionsByUserId(
                            1L, ReportingClock.today()))
                    .thenReturn(Collections.singletonList(testRecurringTransaction));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When
            List<RecurringTransactionResponse> responses =
                    recurringTransactionService.getDueRecurringTransactions(1L);

            // Then
            assertThat(responses).hasSize(1);
            assertThat(responses.get(0).getId()).isEqualTo(1L);

            verify(recurringTransactionRepository)
                    .findDueRecurringTransactionsByUserId(1L, ReportingClock.today());
        }

        @Test
        @DisplayName("Should get recurring transactions by frequency")
        void shouldGetRecurringTransactionsByFrequency() {
            // Given
            when(recurringTransactionRepository.findByUserIdAndFrequency(
                            1L, RecurringFrequency.MONTHLY))
                    .thenReturn(Collections.singletonList(testRecurringTransaction));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When
            List<RecurringTransactionResponse> responses =
                    recurringTransactionService.getRecurringTransactionsByFrequency(
                            1L, RecurringFrequency.MONTHLY);

            // Then
            assertThat(responses).hasSize(1);
            assertThat(responses.get(0).getFrequency()).isEqualTo(RecurringFrequency.MONTHLY);

            verify(recurringTransactionRepository)
                    .findByUserIdAndFrequency(1L, RecurringFrequency.MONTHLY);
        }
    }

    // ========== PAUSE/RESUME TESTS ==========

    @Nested
    @DisplayName("Pause and Resume Recurring Transaction")
    class PauseResumeTests {

        @Test
        @DisplayName("Should pause recurring transaction successfully")
        void shouldPauseRecurringTransaction() {
            // Given
            when(recurringTransactionRepository.findByIdAndUserId(1L, 1L))
                    .thenReturn(Optional.of(testRecurringTransaction));
            when(recurringTransactionRepository.save(any(RecurringTransaction.class)))
                    .thenAnswer(inv -> inv.getArgument(0));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When
            RecurringTransactionResponse response =
                    recurringTransactionService.pauseRecurringTransaction(1L, 1L);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getIsActive()).isFalse();

            ArgumentCaptor<RecurringTransaction> captor =
                    ArgumentCaptor.forClass(RecurringTransaction.class);
            verify(recurringTransactionRepository).save(captor.capture());
            assertThat(captor.getValue().getIsActive()).isFalse();
        }

        @Test
        @DisplayName("Should resume recurring transaction successfully")
        void shouldResumeRecurringTransaction() {
            // Given
            testRecurringTransaction.setIsActive(false); // Start as inactive
            testRecurringTransaction.setNextOccurrence(
                    ReportingClock.today().minusDays(10)); // Recent date

            when(recurringTransactionRepository.findByIdAndUserId(1L, 1L))
                    .thenReturn(Optional.of(testRecurringTransaction));
            when(recurringTransactionRepository.save(any(RecurringTransaction.class)))
                    .thenAnswer(inv -> inv.getArgument(0));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When
            RecurringTransactionResponse response =
                    recurringTransactionService.resumeRecurringTransaction(1L, 1L);

            // Then
            assertThat(response).isNotNull();
            assertThat(response.getIsActive()).isTrue();

            ArgumentCaptor<RecurringTransaction> captor =
                    ArgumentCaptor.forClass(RecurringTransaction.class);
            verify(recurringTransactionRepository).save(captor.capture());
            assertThat(captor.getValue().getIsActive()).isTrue();
        }

        @Test
        @DisplayName("Should adjust next occurrence when resuming old recurring transaction")
        void shouldAdjustNextOccurrenceWhenResumingOldRecurringTransaction() {
            // Given
            testRecurringTransaction.setIsActive(false);
            testRecurringTransaction.setNextOccurrence(
                    ReportingClock.today().minusMonths(2)); // More than 1 month old

            when(recurringTransactionRepository.findByIdAndUserId(1L, 1L))
                    .thenReturn(Optional.of(testRecurringTransaction));
            when(recurringTransactionRepository.save(any(RecurringTransaction.class)))
                    .thenAnswer(inv -> inv.getArgument(0));
            when(accountRepository.findByIdAndUserId(100L, 1L))
                    .thenReturn(Optional.of(testAccount));

            // When
            recurringTransactionService.resumeRecurringTransaction(1L, 1L);

            // Then
            ArgumentCaptor<RecurringTransaction> captor =
                    ArgumentCaptor.forClass(RecurringTransaction.class);
            verify(recurringTransactionRepository).save(captor.capture());
            RecurringTransaction saved = captor.getValue();

            assertThat(saved.getIsActive()).isTrue();
            assertThat(saved.getNextOccurrence()).isEqualTo(ReportingClock.today());
        }
    }

    // ========== PROCESS RECURRING TRANSACTIONS TESTS (CRITICAL) ==========

    @Nested
    @DisplayName("Process Recurring Transactions")
    class ProcessRecurringTransactionsTests {
        @Test
        void shouldCountOnlyCommittedOccurrencesAndContinueAfterFailure() {
            LocalDate date = ReportingClock.today();
            when(userReportingClock.forUser(1L)).thenReturn(ReportingClock.current());
            List<RecurringTransaction> templates =
                    java.util.stream.LongStream.rangeClosed(1, 3)
                            .mapToObj(
                                    id ->
                                            RecurringTransaction.builder()
                                                    .id(id)
                                                    .userId(1L)
                                                    .nextOccurrence(date)
                                                    .frequency(
                                                            org.openfinance.entity
                                                                    .RecurringFrequency.DAILY)
                                                    .build())
                            .toList();
            when(recurringTransactionRepository.findDueRecurringTransactions(any(LocalDate.class)))
                    .thenReturn(templates);
            when(occurrenceService.post(1L, 1L, date)).thenReturn(true);
            when(occurrenceService.post(2L, 1L, date))
                    .thenThrow(new IllegalStateException("Posting failed"));
            when(occurrenceService.post(3L, 1L, date)).thenReturn(false);
            RecurringTransactionService.ProcessingResult result =
                    recurringTransactionService.processRecurringTransactions();
            assertThat(result.getProcessedCount()).isEqualTo(1);
            assertThat(result.getFailedCount()).isEqualTo(1);
            assertThat(result.getErrors()).hasSize(1);
            verify(occurrenceService).post(3L, 1L, date);
            verify(recurringTransactionRepository, never()).save(any());
        }

        @Test
        void shouldProcessOnlyTheRequestedUser() {
            LocalDate date = ReportingClock.today();
            testRecurringTransaction.setNextOccurrence(date);
            when(recurringTransactionRepository.findDueRecurringTransactionsByUserId(1L, date))
                    .thenReturn(List.of(testRecurringTransaction));
            when(occurrenceService.post(testRecurringTransaction.getId(), 1L, date))
                    .thenReturn(true);
            assertThat(
                            recurringTransactionService
                                    .processRecurringTransactionsForUser(1L)
                                    .getProcessedCount())
                    .isEqualTo(1);
            verify(recurringTransactionRepository, never()).findDueRecurringTransactions(any());
        }

        @Test
        void shouldReturnEmptyResultWhenNothingIsDue() {
            when(recurringTransactionRepository.findDueRecurringTransactions(any()))
                    .thenReturn(List.of());
            assertThat(
                            recurringTransactionService
                                    .processRecurringTransactions()
                                    .getProcessedCount())
                    .isZero();
            verifyNoInteractions(occurrenceService);
        }
    }
}
