package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.openfinance.config.CacheConfig;
import org.openfinance.dto.AccountSummary;
import org.openfinance.dto.CashflowSankeyDto;
import org.openfinance.dto.DashboardSummary;
import org.openfinance.dto.NetWorthSummary;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.Category;
import org.openfinance.entity.Institution;
import org.openfinance.entity.Liability;
import org.openfinance.entity.NetWorth;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.entity.User;
import org.openfinance.mapper.TransactionMapper;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionService;
import org.springframework.context.annotation.AnnotationConfigApplicationContext;
import org.springframework.context.i18n.LocaleContextHolder;

/**
 * Unit tests for DashboardService.
 *
 * <p>Tests cover: - Dashboard summary aggregation - Net worth summary retrieval - Account summaries
 * with decryption and sorting - Recent transactions retrieval - Cash flow calculation (income vs
 * expenses) - Spending by category analysis - Edge cases and error handling
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("DashboardService Unit Tests")
class DashboardServiceTest {

    @Test
    void estimatedLiabilityInterestRetainsFractionalCents() {
        LocalDate today = LocalDate.now();
        Liability liability = new Liability();
        liability.setId(2L);
        liability.setUserId(userId);
        liability.setName("Loan");
        liability.setCurrency("EUR");
        liability.setInterestRate("0.5");
        liability.setStartDate(today.withDayOfYear(1));
        when(accountRepository.findByUserIdAndIsActive(userId, true)).thenReturn(List.of());
        when(liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId))
                .thenReturn(List.of(liability));
        when(netWorthService.getStandaloneLiabilityBalanceHistory(
                        any(Liability.class), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(
                        List.of(
                                new org.openfinance.dto.BalanceHistoryPoint(
                                        today, new BigDecimal("1000"))));

        org.openfinance.dto.EstimatedInterestSummary summary =
                dashboardService.getEstimatedInterestSummary(userId, "YTD", today, today);
        assertThat(summary.getTotalEarned().setScale(4, java.math.RoundingMode.HALF_UP))
                .isEqualByComparingTo("-0.0137");
        assertThat(summary.getTotalProjected()).isEqualByComparingTo(summary.getTotalEarned());
        assertThat(summary.getAccounts().getFirst().getProjectedInterest())
                .isEqualByComparingTo(summary.getTotalProjected());
    }

    @Mock private NetWorthService netWorthService;

    @Mock private AccountRepository accountRepository;

    @Mock private TransactionRepository transactionRepository;
    @Mock private org.openfinance.repository.TransactionSplitRepository transactionSplitRepository;
    @Mock private TransactionSplitService transactionSplitService;

    @Mock private TransactionMapper transactionMapper;

    @Mock private EncryptionService encryptionService;

    @Mock private AssetRepository assetRepository;
    @Mock private RealEstateRepository realEstateRepository;
    @Mock private AssetService assetService;
    @Mock private LiabilityService liabilityService;

    @Mock private org.openfinance.repository.LiabilityRepository liabilityRepository;

    @Mock private UserRepository userRepository;

    @Mock private OperationHistoryService operationHistoryService;

    @Mock private DefaultCurrencyProvider defaultCurrencyProvider;

    @Mock private CategoryRepository categoryRepository;

    @org.mockito.Spy
    private org.openfinance.config.BusinessRulesProperties businessRules =
            new org.openfinance.config.BusinessRulesProperties();

    @org.mockito.Spy
    private org.springframework.context.support.StaticMessageSource messageSource =
            new org.springframework.context.support.StaticMessageSource();

    @InjectMocks private DashboardService dashboardService;

    private Long userId;

    @BeforeEach
    void setUp() {
        userId = 1L;
        lenient()
                .when(assetService.getCostBasis(any(Asset.class)))
                .thenAnswer(call -> ((Asset) call.getArgument(0)).getTotalCost());

        // Mock user repository to return a user with EUR base currency
        // Using lenient() because not all tests call methods that need the user
        User mockUser = User.builder().id(userId).username("testuser").baseCurrency("EUR").build();
        lenient().when(userRepository.findById(userId)).thenReturn(Optional.of(mockUser));

        // Mock NetWorthService to return a default NetWorth object
        // Using lenient() because not all tests call these methods
        lenient()
                .when(
                        netWorthService.saveNetWorthSnapshot(
                                anyLong(), any(LocalDate.class), anyString()))
                .thenReturn(createNetWorth());
        lenient()
                .when(netWorthService.calculateMonthlyChange(anyLong()))
                .thenReturn(
                        new NetWorthService.NetWorthChange(
                                BigDecimal.ZERO, BigDecimal.ZERO, false));
        org.openfinance.testutil.DefaultCurrencyProviderMocks.stub(
                defaultCurrencyProvider, userRepository);
    }

    // ==================== getDashboardSummary Tests ====================

    @Test
    @DisplayName("Should get dashboard summary successfully")
    void shouldGetDashboardSummarySuccessfully() {
        // Arrange
        NetWorthSummary netWorthSummary =
                NetWorthSummary.builder()
                        .date(LocalDate.now())
                        .totalAssets(new BigDecimal("10000"))
                        .totalLiabilities(new BigDecimal("2000"))
                        .netWorth(new BigDecimal("8000"))
                        .monthlyChangeAmount(new BigDecimal("500"))
                        .monthlyChangePercentage(new BigDecimal("6.67"))
                        .currency("EUR")
                        .build();

        List<Account> accounts =
                List.of(
                        createAccount(100L, "Checking", new BigDecimal("5000")),
                        createAccount(101L, "Savings", new BigDecimal("3000")));

        when(netWorthService.saveNetWorthSnapshot(eq(userId), any(LocalDate.class), eq("EUR")))
                .thenReturn(createNetWorth());
        when(netWorthService.calculateMonthlyChange(userId))
                .thenReturn(
                        new NetWorthService.NetWorthChange(
                                new BigDecimal("500"), new BigDecimal("6.67"), true));
        when(accountRepository.findByUserIdAndIsActive(userId, true)).thenReturn(accounts);
        when(transactionRepository.findByUserId(
                        eq(userId), any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(new org.springframework.data.domain.PageImpl<>(List.of()));
        when(transactionRepository.countByUserId(userId)).thenReturn(0L);

        // Act
        DashboardSummary result = dashboardService.getDashboardSummary(userId);

        // Assert
        assertThat(result).isNotNull();
        assertThat(result.getNetWorth()).isNotNull();
        assertThat(result.getAccounts()).hasSize(2);
        assertThat(result.getRecentTransactions()).isEmpty();
        assertThat(result.getTotalAccounts()).isEqualTo(2);
        assertThat(result.getTotalTransactions()).isZero();
        assertThat(result.getBaseCurrency()).isEqualTo("EUR");

        verify(netWorthService).saveNetWorthSnapshot(eq(userId), any(LocalDate.class), eq("EUR"));
        verify(accountRepository).findByUserIdAndIsActive(userId, true);
        verify(transactionRepository).countByUserId(userId);
    }

    @Test
    @DisplayName("Should throw exception when user ID is null for dashboard summary")
    void shouldThrowExceptionWhenUserIdIsNullForDashboard() {
        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getDashboardSummary(null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("User ID cannot be null");

        verifyNoInteractions(netWorthService, accountRepository, transactionRepository);
    }

    @Test
    @DisplayName("Should handle no net worth snapshot scenario")
    void shouldHandleNoNetWorthSnapshotScenario() {
        // Arrange
        when(netWorthService.saveNetWorthSnapshot(eq(userId), any(LocalDate.class), eq("EUR")))
                .thenReturn(createNetWorth());
        when(netWorthService.calculateMonthlyChange(userId))
                .thenReturn(
                        new NetWorthService.NetWorthChange(
                                BigDecimal.ZERO, BigDecimal.ZERO, false));
        when(accountRepository.findByUserIdAndIsActive(userId, true)).thenReturn(List.of());
        when(transactionRepository.findByUserId(
                        eq(userId), any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(new org.springframework.data.domain.PageImpl<>(List.of()));
        when(transactionRepository.countByUserId(userId)).thenReturn(0L);

        // Act
        DashboardSummary result = dashboardService.getDashboardSummary(userId);

        // Assert
        assertThat(result).isNotNull();
        verify(netWorthService).saveNetWorthSnapshot(eq(userId), any(LocalDate.class), eq("EUR"));
    }

    // ==================== getNetWorthSummary Tests ====================

    @Test
    @DisplayName("Should get net worth summary with existing snapshot")
    void shouldGetNetWorthSummaryWithExistingSnapshot() {
        // Arrange
        NetWorth netWorth = createNetWorth();
        when(netWorthService.saveNetWorthSnapshot(eq(userId), any(LocalDate.class), eq("EUR")))
                .thenReturn(netWorth);
        when(netWorthService.calculateMonthlyChange(userId))
                .thenReturn(
                        new NetWorthService.NetWorthChange(
                                new BigDecimal("500"), new BigDecimal("6.67"), true));

        // Act
        NetWorthSummary result = dashboardService.getNetWorthSummary(userId);

        // Assert
        assertThat(result).isNotNull();
        assertThat(result.getDate()).isEqualTo(netWorth.getSnapshotDate());
        assertThat(result.getTotalAssets()).isEqualByComparingTo(netWorth.getTotalAssets());
        assertThat(result.getTotalLiabilities())
                .isEqualByComparingTo(netWorth.getTotalLiabilities());
        assertThat(result.getNetWorth()).isEqualByComparingTo(netWorth.getNetWorth());
        assertThat(result.getMonthlyChangeAmount()).isEqualByComparingTo(new BigDecimal("500"));
        assertThat(result.getMonthlyChangePercentage())
                .isEqualByComparingTo(new BigDecimal("6.67"));
        assertThat(result.getCurrency()).isEqualTo("EUR");

        verify(netWorthService).saveNetWorthSnapshot(eq(userId), any(LocalDate.class), eq("EUR"));
        verify(netWorthService).calculateMonthlyChange(userId);
    }

    @Test
    @DisplayName("Should create snapshot when none exists for net worth summary")
    void shouldCreateSnapshotWhenNoneExistsForNetWorth() {
        // Arrange
        when(netWorthService.saveNetWorthSnapshot(eq(userId), any(LocalDate.class), eq("EUR")))
                .thenReturn(createNetWorth());
        when(netWorthService.calculateMonthlyChange(userId))
                .thenReturn(
                        new NetWorthService.NetWorthChange(
                                BigDecimal.ZERO, BigDecimal.ZERO, false));

        // Act
        NetWorthSummary result = dashboardService.getNetWorthSummary(userId);

        // Assert
        assertThat(result).isNotNull();
        verify(netWorthService).saveNetWorthSnapshot(eq(userId), any(LocalDate.class), eq("EUR"));
    }

    @Test
    @DisplayName("Should throw exception when user ID is null for net worth summary")
    void shouldThrowExceptionWhenUserIdIsNullForNetWorth() {
        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getNetWorthSummary(null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("User ID cannot be null");

        verifyNoInteractions(netWorthService);
    }

    // ==================== getAccountSummaries Tests ====================

    @Test
    @DisplayName("Should get account summaries decrypted")
    void shouldGetAccountSummariesDecrypted() {
        // Arrange
        List<Account> accounts =
                List.of(
                        createAccount(100L, "Checking Account", new BigDecimal("5000")),
                        createAccount(101L, "Savings Account", new BigDecimal("3000")));

        when(accountRepository.findByUserIdAndIsActive(userId, true)).thenReturn(accounts);

        // Act
        List<AccountSummary> result = dashboardService.getAccountSummaries(userId);

        // Assert
        assertThat(result).hasSize(2);
        assertThat(result.get(0).getName()).isEqualTo("Checking Account");
        assertThat(result.get(1).getName()).isEqualTo("Savings Account");

        verify(accountRepository).findByUserIdAndIsActive(userId, true);
    }

    @Test
    @DisplayName("Should sort account summaries by balance descending")
    void shouldSortAccountSummariesByBalanceDescending() {
        // Arrange
        List<Account> accounts =
                List.of(
                        createAccount(100L, "low_balance", new BigDecimal("1000")),
                        createAccount(101L, "high_balance", new BigDecimal("9000")),
                        createAccount(102L, "medium_balance", new BigDecimal("5000")));

        when(accountRepository.findByUserIdAndIsActive(userId, true)).thenReturn(accounts);

        // Act
        List<AccountSummary> result = dashboardService.getAccountSummaries(userId);

        // Assert
        assertThat(result).hasSize(3);
        assertThat(result.get(0).getBalance())
                .isEqualByComparingTo(new BigDecimal("9000")); // Highest first
        assertThat(result.get(1).getBalance()).isEqualByComparingTo(new BigDecimal("5000"));
        assertThat(result.get(2).getBalance())
                .isEqualByComparingTo(new BigDecimal("1000")); // Lowest last
    }

    @Test
    @DisplayName("Should return empty list when no accounts exist")
    void shouldReturnEmptyListWhenNoAccounts() {
        // Arrange
        when(accountRepository.findByUserIdAndIsActive(userId, true)).thenReturn(List.of());

        // Act
        List<AccountSummary> result = dashboardService.getAccountSummaries(userId);

        // Assert
        assertThat(result).isEmpty();
        verify(accountRepository).findByUserIdAndIsActive(userId, true);
    }

    // ==================== getRecentTransactions Tests ====================

    @Test
    @DisplayName("Should get recent transactions decrypted")
    void shouldGetRecentTransactionsDecrypted() {
        // Arrange
        int limit = 5;
        List<Transaction> transactions =
                List.of(
                        createTransaction(1L, "Description 1"),
                        createTransaction(2L, "Description 2"));

        TransactionResponse response1 = new TransactionResponse();
        response1.setId(1L);
        TransactionResponse response2 = new TransactionResponse();
        response2.setId(2L);

        org.springframework.data.domain.Page<Transaction> page =
                new org.springframework.data.domain.PageImpl<>(transactions);
        when(transactionRepository.findByUserId(
                        eq(userId), any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(page);
        when(transactionMapper.toResponse(any(Transaction.class))).thenReturn(response1, response2);

        // Act
        List<TransactionResponse> result = dashboardService.getRecentTransactions(userId, limit);

        // Assert
        assertThat(result).hasSize(2);
        assertThat(result.get(0).getDescription()).isEqualTo("Description 1");
        assertThat(result.get(1).getDescription()).isEqualTo("Description 2");

        verify(transactionRepository)
                .findByUserId(eq(userId), any(org.springframework.data.domain.Pageable.class));
        verify(transactionMapper, times(2)).toResponse(any(Transaction.class));
    }

    @Test
    @DisplayName("Should limit transactions to specified number")
    void shouldLimitTransactionsToSpecifiedNumber() {
        // Arrange
        int limit = 2;
        List<Transaction> transactions =
                List.of(
                        createTransaction(1L, "desc1"),
                        createTransaction(2L, "desc2"),
                        createTransaction(3L, "desc3"),
                        createTransaction(4L, "desc4"));

        org.springframework.data.domain.Page<Transaction> page =
                new org.springframework.data.domain.PageImpl<>(transactions.subList(0, limit));
        when(transactionRepository.findByUserId(
                        eq(userId), any(org.springframework.data.domain.Pageable.class)))
                .thenReturn(page);
        when(transactionMapper.toResponse(any(Transaction.class)))
                .thenAnswer(
                        inv -> {
                            TransactionResponse r = new TransactionResponse();
                            r.setId(((Transaction) inv.getArgument(0)).getId());
                            return r;
                        });

        // Act
        List<TransactionResponse> result = dashboardService.getRecentTransactions(userId, limit);

        // Assert
        assertThat(result).hasSize(2); // Should be limited to 2
    }

    @Test
    @DisplayName("Should throw exception when limit is zero or negative")
    void shouldThrowExceptionWhenLimitIsZeroOrNegative() {
        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getRecentTransactions(userId, 0))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Limit must be positive");

        assertThatThrownBy(() -> dashboardService.getRecentTransactions(userId, -1))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Limit must be positive");
    }

    // ==================== getCashFlow Tests ====================

    @Test
    @DisplayName("Should calculate cash flow with income and expenses")
    void shouldCalculateCashFlowWithIncomeAndExpenses() {
        // Arrange
        int period = 30;
        LocalDate startDate = LocalDate.now().minusDays(period - 1L);
        LocalDate endDate = LocalDate.now();

        List<Transaction> transactions =
                List.of(
                        createTransaction(
                                1L, TransactionType.INCOME, new BigDecimal("3000"), false),
                        createTransaction(2L, TransactionType.INCOME, new BigDecimal("500"), false),
                        createTransaction(
                                3L, TransactionType.EXPENSE, new BigDecimal("1000"), false),
                        createTransaction(
                                4L, TransactionType.EXPENSE, new BigDecimal("500"), false));

        when(transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate))
                .thenReturn(transactions);

        // Act
        Map<String, BigDecimal> result = dashboardService.getCashFlow(userId, period);

        // Assert
        assertThat(result).containsKeys("income", "expenses", "netCashFlow");
        assertThat(result.get("income")).isEqualByComparingTo(new BigDecimal("3500"));
        assertThat(result.get("expenses")).isEqualByComparingTo(new BigDecimal("1500"));
        assertThat(result.get("netCashFlow")).isEqualByComparingTo(new BigDecimal("2000"));

        verify(transactionRepository).findByUserIdAndDateBetween(userId, startDate, endDate);
    }

    @Test
    @DisplayName("Should return zero when no transactions exist for cash flow")
    void shouldReturnZeroWhenNoTransactionsForCashFlow() {
        // Arrange
        int period = 30;
        LocalDate startDate = LocalDate.now().minusDays(period - 1L);
        LocalDate endDate = LocalDate.now();

        when(transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate))
                .thenReturn(List.of());

        // Act
        Map<String, BigDecimal> result = dashboardService.getCashFlow(userId, period);

        // Assert
        assertThat(result.get("income")).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(result.get("expenses")).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(result.get("netCashFlow")).isEqualByComparingTo(BigDecimal.ZERO);
    }

    @Test
    @DisplayName("Should exclude deleted transactions from cash flow")
    void shouldExcludeDeletedTransactionsFromCashFlow() {
        // Arrange
        int period = 30;
        LocalDate startDate = LocalDate.now().minusDays(period - 1L);
        LocalDate endDate = LocalDate.now();

        List<Transaction> transactions =
                List.of(
                        createTransaction(
                                1L,
                                TransactionType.INCOME,
                                new BigDecimal("1000"),
                                false), // Active
                        createTransaction(
                                2L,
                                TransactionType.INCOME,
                                new BigDecimal("500"),
                                true), // Deleted -
                        // should be
                        // excluded
                        createTransaction(
                                3L, TransactionType.EXPENSE, new BigDecimal("300"), false) // Active
                        );

        when(transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate))
                .thenReturn(transactions);

        // Act
        Map<String, BigDecimal> result = dashboardService.getCashFlow(userId, period);

        // Assert
        assertThat(result.get("income"))
                .isEqualByComparingTo(new BigDecimal("1000")); // Only active income
        assertThat(result.get("expenses")).isEqualByComparingTo(new BigDecimal("300"));
        assertThat(result.get("netCashFlow")).isEqualByComparingTo(new BigDecimal("700"));
    }

    @Test
    @DisplayName("Should exclude internal transfer legs from cash flow")
    void shouldExcludeTransferLegsFromCashFlow() {
        // Arrange
        int period = 30;
        LocalDate startDate = LocalDate.now().minusDays(period - 1L);
        LocalDate endDate = LocalDate.now();

        Transaction realIncome =
                createTransaction(1L, TransactionType.INCOME, new BigDecimal("1000"), false);
        Transaction realExpense =
                createTransaction(2L, TransactionType.EXPENSE, new BigDecimal("300"), false);
        // A transfer between the user's own accounts, persisted as two linked legs
        // (INCOME on the destination, EXPENSE on the source). Both carry a transferId and
        // must be excluded from income/expense cash flow.
        Transaction transferIn =
                Transaction.builder()
                        .id(3L)
                        .userId(userId)
                        .accountId(100L)
                        .type(TransactionType.INCOME)
                        .amount(new BigDecimal("500"))
                        .transferId("transfer-abc")
                        .date(LocalDate.now())
                        .isDeleted(false)
                        .build();
        Transaction transferOut =
                Transaction.builder()
                        .id(4L)
                        .userId(userId)
                        .accountId(200L)
                        .type(TransactionType.EXPENSE)
                        .amount(new BigDecimal("500"))
                        .transferId("transfer-abc")
                        .date(LocalDate.now())
                        .isDeleted(false)
                        .build();

        when(transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate))
                .thenReturn(List.of(realIncome, realExpense, transferIn, transferOut));

        // Act
        Map<String, BigDecimal> result = dashboardService.getCashFlow(userId, period);

        // Assert — transfer legs are ignored; only the real income/expense count.
        assertThat(result.get("income")).isEqualByComparingTo(new BigDecimal("1000"));
        assertThat(result.get("expenses")).isEqualByComparingTo(new BigDecimal("300"));
        assertThat(result.get("netCashFlow")).isEqualByComparingTo(new BigDecimal("700"));
    }

    @Test
    @DisplayName("Should throw exception when period is zero or negative for cash flow")
    void shouldThrowExceptionWhenPeriodIsZeroOrNegativeForCashFlow() {
        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getCashFlow(userId, 0))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Period must be positive");

        assertThatThrownBy(() -> dashboardService.getCashFlow(userId, -10))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Period must be positive");
    }

    // ==================== getSpendingByCategory Tests ====================

    @Test
    @DisplayName("Should group spending by category and sort")
    void shouldGroupSpendingByCategoryAndSort() {
        // Arrange
        int period = 30;
        LocalDate startDate = LocalDate.now().minusDays(period - 1L);
        LocalDate endDate = LocalDate.now();

        List<Transaction> transactions =
                List.of(
                        createTransaction(
                                1L,
                                TransactionType.EXPENSE,
                                new BigDecimal("500"),
                                false,
                                10L), // Category
                        // 10
                        createTransaction(
                                2L,
                                TransactionType.EXPENSE,
                                new BigDecimal("300"),
                                false,
                                10L), // Category
                        // 10
                        createTransaction(
                                3L,
                                TransactionType.EXPENSE,
                                new BigDecimal("1000"),
                                false,
                                20L), // Category
                        // 20
                        // (highest)
                        createTransaction(
                                4L,
                                TransactionType.EXPENSE,
                                new BigDecimal("200"),
                                false,
                                30L), // Category
                        // 30
                        createTransaction(
                                5L,
                                TransactionType.INCOME,
                                new BigDecimal("2000"),
                                false,
                                40L) // Income
                        // -
                        // excluded
                        );

        when(transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate))
                .thenReturn(transactions);

        // Act
        Map<String, BigDecimal> result = dashboardService.getSpendingByCategory(userId, period);

        // Assert
        assertThat(result).hasSize(3);
        assertThat(result).containsKeys("Category_20", "Category_10", "Category_30");
        assertThat(result.get("Category_20"))
                .isEqualByComparingTo(new BigDecimal("1000")); // Highest
        assertThat(result.get("Category_10"))
                .isEqualByComparingTo(new BigDecimal("800")); // 500 + 300
        assertThat(result.get("Category_30")).isEqualByComparingTo(new BigDecimal("200")); // Lowest

        // Verify sorting (highest first)
        List<String> keys = List.copyOf(result.keySet());
        assertThat(keys.get(0)).isEqualTo("Category_20"); // Highest spending first
    }

    @Test
    @DisplayName("Should handle uncategorized transactions")
    void shouldHandleUncategorizedTransactions() {
        // Arrange
        int period = 30;
        LocalDate startDate = LocalDate.now().minusDays(period - 1L);
        LocalDate endDate = LocalDate.now();

        List<Transaction> transactions =
                List.of(
                        createTransaction(
                                1L,
                                TransactionType.EXPENSE,
                                new BigDecimal("500"),
                                false,
                                null), // Uncategorized
                        createTransaction(
                                2L,
                                TransactionType.EXPENSE,
                                new BigDecimal("300"),
                                false,
                                null), // Uncategorized
                        createTransaction(
                                3L,
                                TransactionType.EXPENSE,
                                new BigDecimal("200"),
                                false,
                                10L) // Categorized
                        );

        when(transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate))
                .thenReturn(transactions);

        // Act
        Map<String, BigDecimal> result = dashboardService.getSpendingByCategory(userId, period);

        // Assert
        assertThat(result).containsKeys("Uncategorized", "Category_10");
        assertThat(result.get("Uncategorized"))
                .isEqualByComparingTo(new BigDecimal("800")); // 500 + 300
        assertThat(result.get("Category_10")).isEqualByComparingTo(new BigDecimal("200"));
    }

    @Test
    @DisplayName("Should return empty map when no expenses exist")
    void shouldReturnEmptyMapWhenNoExpenses() {
        // Arrange
        int period = 30;
        LocalDate startDate = LocalDate.now().minusDays(period - 1L);
        LocalDate endDate = LocalDate.now();

        when(transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate))
                .thenReturn(List.of());

        // Act
        Map<String, BigDecimal> result = dashboardService.getSpendingByCategory(userId, period);

        // Assert
        assertThat(result).isEmpty();
    }

    @Test
    @DisplayName("Should throw exception when period is zero or negative for spending")
    void shouldThrowExceptionWhenPeriodIsZeroOrNegativeForSpending() {
        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getSpendingByCategory(userId, 0))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Period must be positive");

        assertThatThrownBy(() -> dashboardService.getSpendingByCategory(userId, -5))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("Period must be positive");
    }

    // ==================== getAssetAllocation Tests ====================

    @Test
    @DisplayName("Should calculate asset allocation with multiple asset types")
    void shouldCalculateAssetAllocationWithMultipleTypes() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency("EUR").build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("100"),
                                new BigDecimal("10"),
                                new BigDecimal("15")), // Total: 1500
                        createAsset(
                                2L,
                                AssetType.STOCK,
                                new BigDecimal("50"),
                                new BigDecimal("20"),
                                new BigDecimal("30")), // Total: 1500
                        createAsset(
                                3L,
                                AssetType.CRYPTO,
                                new BigDecimal("2"),
                                new BigDecimal("5000"),
                                new BigDecimal("10000")), // Total: 20000
                        createAsset(
                                4L,
                                AssetType.BOND,
                                new BigDecimal("10"),
                                new BigDecimal("100"),
                                new BigDecimal("105")) // Total: 1050
                        );
        // Total portfolio value: 24,050

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        // Act
        List<org.openfinance.dto.AssetAllocation> result =
                dashboardService.getAssetAllocation(userId);

        // Assert
        assertThat(result).hasSize(3); // STOCK, CRYPTO, BOND

        // Verify CRYPTO allocation (highest)
        org.openfinance.dto.AssetAllocation cryptoAllocation = result.get(0);
        assertThat(cryptoAllocation.getType()).isEqualTo(AssetType.CRYPTO);
        assertThat(cryptoAllocation.getTypeName()).isEqualTo("Cryptocurrency");
        assertThat(cryptoAllocation.getTotalValue()).isEqualByComparingTo(new BigDecimal("20000"));
        assertThat(cryptoAllocation.getPercentage())
                .isEqualByComparingTo(new BigDecimal("83.16")); // 20000/24050
        // * 100
        assertThat(cryptoAllocation.getAssetCount()).isEqualTo(1);
        assertThat(cryptoAllocation.getCurrency()).isEqualTo("EUR");

        // Verify STOCK allocation (second)
        org.openfinance.dto.AssetAllocation stockAllocation = result.get(1);
        assertThat(stockAllocation.getType()).isEqualTo(AssetType.STOCK);
        assertThat(stockAllocation.getTotalValue()).isEqualByComparingTo(new BigDecimal("3000"));
        assertThat(stockAllocation.getPercentage())
                .isEqualByComparingTo(new BigDecimal("12.47")); // 3000/24050
        // * 100
        assertThat(stockAllocation.getAssetCount()).isEqualTo(2);

        // Verify BOND allocation (third)
        org.openfinance.dto.AssetAllocation bondAllocation = result.get(2);
        assertThat(bondAllocation.getType()).isEqualTo(AssetType.BOND);
        assertThat(bondAllocation.getTotalValue()).isEqualByComparingTo(new BigDecimal("1050"));
        assertThat(bondAllocation.getAssetCount()).isEqualTo(1);

        verify(assetRepository).findCurrentHoldingsByUserId(userId);
        verify(userRepository).findById(userId);
    }

    @Test
    @DisplayName("Should return empty list when no assets exist for allocation")
    void shouldReturnEmptyListWhenNoAssetsForAllocation() {
        // Arrange
        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(List.of());

        // Act
        List<org.openfinance.dto.AssetAllocation> result =
                dashboardService.getAssetAllocation(userId);

        // Assert
        assertThat(result).isEmpty();
        verify(assetRepository).findCurrentHoldingsByUserId(userId);
        verifyNoInteractions(userRepository);
    }

    @Test
    @DisplayName("Should return empty list when total portfolio value is zero")
    void shouldReturnEmptyListWhenTotalValueIsZero() {
        // Arrange
        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                BigDecimal.ZERO,
                                BigDecimal.ZERO,
                                BigDecimal.ZERO),
                        createAsset(
                                2L,
                                AssetType.CRYPTO,
                                BigDecimal.ZERO,
                                BigDecimal.ZERO,
                                BigDecimal.ZERO));

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);

        // Act
        List<org.openfinance.dto.AssetAllocation> result =
                dashboardService.getAssetAllocation(userId);

        // Assert
        assertThat(result).isEmpty();
        verify(assetRepository).findCurrentHoldingsByUserId(userId);
    }

    @Test
    @DisplayName("Should handle single asset type allocation")
    void shouldHandleSingleAssetTypeAllocation() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency("USD").build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("100"),
                                new BigDecimal("50"),
                                new BigDecimal("55")),
                        createAsset(
                                2L,
                                AssetType.STOCK,
                                new BigDecimal("50"),
                                new BigDecimal("100"),
                                new BigDecimal("110")));

        assets.forEach(asset -> asset.setCurrency("USD"));
        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        // Act
        List<org.openfinance.dto.AssetAllocation> result =
                dashboardService.getAssetAllocation(userId);

        // Assert
        assertThat(result).hasSize(1);
        assertThat(result.get(0).getType()).isEqualTo(AssetType.STOCK);
        assertThat(result.get(0).getTotalValue())
                .isEqualByComparingTo(new BigDecimal("11000")); // 100*55 +
        // 50*110
        assertThat(result.get(0).getPercentage()).isEqualByComparingTo(new BigDecimal("100.00"));
        assertThat(result.get(0).getAssetCount()).isEqualTo(2);
        assertThat(result.get(0).getCurrency()).isEqualTo("USD");
    }

    @Test
    @DisplayName("Should use default currency when user base currency is null")
    void shouldUseDefaultCurrencyWhenBaseCurrencyIsNull() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency(null).build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("10"),
                                new BigDecimal("50"),
                                new BigDecimal("60")));

        assets.forEach(asset -> asset.setCurrency("USD"));
        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        // Act
        List<org.openfinance.dto.AssetAllocation> result =
                dashboardService.getAssetAllocation(userId);

        // Assert
        assertThat(result).hasSize(1);
        assertThat(result.get(0).getCurrency())
                .isEqualTo("USD"); // Default fallback (mocked provider)
    }

    @Test
    @DisplayName("Should sort asset allocation by total value descending")
    void shouldSortAssetAllocationByValueDescending() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency("EUR").build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.BOND,
                                new BigDecimal("10"),
                                new BigDecimal("100"),
                                new BigDecimal("100")), // 1000 (third)
                        createAsset(
                                2L,
                                AssetType.CRYPTO,
                                new BigDecimal("5"),
                                new BigDecimal("1000"),
                                new BigDecimal("2000")), // 10000 (first)
                        createAsset(
                                3L,
                                AssetType.STOCK,
                                new BigDecimal("50"),
                                new BigDecimal("50"),
                                new BigDecimal("100")) // 5000 (second)
                        );

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));

        // Act
        List<org.openfinance.dto.AssetAllocation> result =
                dashboardService.getAssetAllocation(userId);

        // Assert
        assertThat(result).hasSize(3);
        assertThat(result.get(0).getType()).isEqualTo(AssetType.CRYPTO); // Highest
        assertThat(result.get(0).getTotalValue()).isEqualByComparingTo(new BigDecimal("10000"));
        assertThat(result.get(1).getType()).isEqualTo(AssetType.STOCK);
        assertThat(result.get(1).getTotalValue()).isEqualByComparingTo(new BigDecimal("5000"));
        assertThat(result.get(2).getType()).isEqualTo(AssetType.BOND); // Lowest
        assertThat(result.get(2).getTotalValue()).isEqualByComparingTo(new BigDecimal("1000"));
    }

    @Test
    @DisplayName("Should throw exception when user ID is null for asset allocation")
    void shouldThrowExceptionWhenUserIdIsNullForAllocation() {
        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getAssetAllocation(null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("User ID cannot be null");

        verifyNoInteractions(assetRepository, userRepository);
    }

    @Test
    @DisplayName("Should throw exception when user not found for asset allocation")
    void shouldThrowExceptionWhenUserNotFoundForAllocation() {
        // Arrange
        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("10"),
                                new BigDecimal("50"),
                                new BigDecimal("60")));

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.empty());

        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getAssetAllocation(userId))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("User not found with ID: " + userId);

        verify(assetRepository).findCurrentHoldingsByUserId(userId);
        verify(userRepository).findById(userId);
    }

    // ==================== getPortfolioPerformance Tests ====================

    @Test
    @DisplayName("Should not misrepresent net-worth snapshots as portfolio performance")
    void shouldNotUseNetWorthHistoryAsPortfolioPerformance() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency("EUR").build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("100"),
                                new BigDecimal("50"),
                                new BigDecimal("60")), // Cost: 5000, Value: 6000
                        createAsset(
                                2L,
                                AssetType.CRYPTO,
                                new BigDecimal("2"),
                                new BigDecimal("5000"),
                                new BigDecimal("7000")) // Cost: 10000, Value: 14000
                        );
        // Total cost: 15000, Total value: 20000, Gain: 5000 (33.33%)

        List<NetWorth> netWorthHistory =
                List.of(
                        createNetWorthWithDate(
                                LocalDate.now().minusDays(30), new BigDecimal("18000")),
                        createNetWorthWithDate(
                                LocalDate.now().minusDays(15), new BigDecimal("19000")),
                        createNetWorthWithDate(LocalDate.now(), new BigDecimal("20000")));

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(netWorthService.getNetWorthHistory(
                        eq(userId), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(netWorthHistory);

        // Act
        List<org.openfinance.dto.PortfolioPerformance> result =
                dashboardService.getPortfolioPerformance(userId, 365);

        // Assert
        assertThat(result).hasSize(3);

        // Verify Total Value metric
        org.openfinance.dto.PortfolioPerformance totalValue = result.get(0);
        assertThat(totalValue.getLabel()).isEqualTo("Total Value");
        assertThat(totalValue.getCurrentValue()).isEqualByComparingTo(new BigDecimal("20000"));
        assertThat(totalValue.getChangeAmount()).isNull();
        assertThat(totalValue.getChangePercentage()).isNull();
        assertThat(totalValue.getCurrency()).isEqualTo("EUR");
        assertThat(totalValue.getSparklineData()).isEmpty();

        // Verify Unrealized Gain metric
        org.openfinance.dto.PortfolioPerformance unrealizedGain = result.get(1);
        assertThat(unrealizedGain.getLabel()).isEqualTo("Unrealized Gain");
        assertThat(unrealizedGain.getCurrentValue()).isEqualByComparingTo(new BigDecimal("5000"));
        assertThat(unrealizedGain.getChangePercentage())
                .isEqualByComparingTo(new BigDecimal("33.33")); // 5000/15000
        // * 100

        // Verify Cost Basis metric
        org.openfinance.dto.PortfolioPerformance costBasis = result.get(2);
        assertThat(costBasis.getLabel()).isEqualTo("Cost Basis");
        assertThat(costBasis.getCurrentValue()).isEqualByComparingTo(new BigDecimal("15000"));
        assertThat(costBasis.getChangeAmount()).isEqualByComparingTo(BigDecimal.ZERO);

        verify(assetRepository).findCurrentHoldingsByUserId(userId);
        verify(userRepository).findById(userId);
        verifyNoInteractions(netWorthService);
    }

    @Test
    @DisplayName("Should return empty list when no assets exist for performance")
    void shouldReturnEmptyListWhenNoAssetsForPerformance() {
        // Arrange
        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(List.of());

        // Act
        List<org.openfinance.dto.PortfolioPerformance> result =
                dashboardService.getPortfolioPerformance(userId, 365);

        // Assert
        assertThat(result).isEmpty();
        verify(assetRepository).findCurrentHoldingsByUserId(userId);
        verifyNoInteractions(userRepository, netWorthService);
    }

    @Test
    @DisplayName(
            "Yearly rows use reconstructed reporting-currency balances through the current year")
    void yearlyBalanceUsesSharedDatedBalances() {
        // An EUR account and an XOF account, with a transfer from XOF -> EUR persisted
        // as two
        // rows (each in its own native currency). The EUR account's own INCOME row
        // already
        // captures the credit; the XOF source row (millions) must NOT leak into the EUR
        // account's reconstructed year-end balances.
        Account eur = createAccountWithCurrency(1L, "EUR Account", new BigDecimal("150.00"), "EUR");
        Account xof =
                createAccountWithCurrency(2L, "XOF Account", new BigDecimal("1000000.00"), "XOF");

        // Early EUR income (2023) so the reconstructed year range includes a
        // pre-transfer year.
        Transaction earlyIncome =
                Transaction.builder()
                        .id(10L)
                        .userId(userId)
                        .accountId(1L)
                        .type(TransactionType.INCOME)
                        .amount(new BigDecimal("50.00"))
                        .date(LocalDate.of(2023, 1, 1))
                        .isDeleted(false)
                        .build();
        // Transfer source row on the XOF account (native XOF, millions).
        Transaction transferSourceXof =
                Transaction.builder()
                        .id(11L)
                        .userId(userId)
                        .accountId(2L)
                        .toAccountId(1L)
                        .type(TransactionType.EXPENSE)
                        .amount(new BigDecimal("1000000.00"))
                        .currency("XOF")
                        .date(LocalDate.of(2024, 6, 1))
                        .isDeleted(false)
                        .build();
        // Transfer destination row on the EUR account (native EUR).
        Transaction transferDestEur =
                Transaction.builder()
                        .id(12L)
                        .userId(userId)
                        .accountId(1L)
                        .toAccountId(2L)
                        .type(TransactionType.INCOME)
                        .amount(new BigDecimal("100.00"))
                        .currency("EUR")
                        .date(LocalDate.of(2024, 6, 1))
                        .isDeleted(false)
                        .build();

        when(transactionRepository.findByUserId(userId))
                .thenReturn(List.of(earlyIncome, transferSourceXof, transferDestEur));
        when(accountRepository.findAllForHistoryWithInstitution(userId))
                .thenReturn(List.of(eur, xof));
        when(netWorthService.getAccountBalancesAt(eq(userId), any(LocalDate.class), eq("EUR")))
                .thenAnswer(
                        call ->
                                Map.of(
                                        1L,
                                        new BigDecimal(
                                                ((LocalDate) call.getArgument(1)).getYear() == 2023
                                                        ? "50"
                                                        : "150"),
                                        2L,
                                        BigDecimal.ZERO));
        when(netWorthService.getNetWorthHistory(
                        anyLong(), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of());

        org.openfinance.dto.YearlyBalanceResponse response =
                dashboardService.getYearlyBalanceVariations(userId);

        assertThat(response.getYears())
                .containsExactlyElementsOf(
                        java.util.stream.IntStream.rangeClosed(2023, LocalDate.now().getYear())
                                .boxed()
                                .toList());

        org.openfinance.dto.YearlyBalanceResponse.YearlyBalanceEntry eurEntry =
                response.getAccounts().stream()
                        .filter(a -> a.getId().equals(1L))
                        .findFirst()
                        .orElseThrow();
        Map<Integer, BigDecimal> eurByYear =
                eurEntry.getData().stream()
                        .collect(
                                java.util.stream.Collectors.toMap(
                                        org.openfinance.dto.YearlyBalanceResponse.YearlyDataPoint
                                                ::getYear,
                                        org.openfinance.dto.YearlyBalanceResponse.YearlyDataPoint
                                                ::getAmount));

        // 2024 year-end = current EUR balance (150). 2023 year-end = 150 − 100 (the
        // 2024
        // transfer income) = 50. Without the fix, the XOF source row (1,000,000) would
        // leak
        // in, yielding ~ −999,950.
        assertThat(eurByYear.get(2024)).isEqualByComparingTo(new BigDecimal("150.00"));
        assertThat(eurByYear.get(2023)).isEqualByComparingTo(new BigDecimal("50.00"));
    }

    @Test
    @DisplayName("Should handle zero cost basis for performance")
    void shouldHandleZeroCostBasisForPerformance() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency("EUR").build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                BigDecimal.ZERO,
                                BigDecimal.ZERO,
                                new BigDecimal("100")));

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(netWorthService.getNetWorthHistory(
                        eq(userId), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of());

        // Act
        List<org.openfinance.dto.PortfolioPerformance> result =
                dashboardService.getPortfolioPerformance(userId, 365);

        // Assert
        assertThat(result).hasSize(3);
        org.openfinance.dto.PortfolioPerformance unrealizedGain = result.get(1);
        assertThat(unrealizedGain.getChangePercentage())
                .isEqualByComparingTo(BigDecimal.ZERO); // Avoid
        // division by
        // zero
    }

    @Test
    @DisplayName("Should handle no historical data for sparklines")
    void shouldHandleNoHistoricalDataForSparklines() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency("USD").build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("10"),
                                new BigDecimal("50"),
                                new BigDecimal("60")));

        assets.forEach(asset -> asset.setCurrency("USD"));
        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(netWorthService.getNetWorthHistory(
                        eq(userId), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of());

        // Act
        List<org.openfinance.dto.PortfolioPerformance> result =
                dashboardService.getPortfolioPerformance(userId, 365);

        // Assert
        assertThat(result).hasSize(3);
        org.openfinance.dto.PortfolioPerformance totalValue = result.get(0);
        assertThat(totalValue.getSparklineData()).isEmpty();
        assertThat(totalValue.getChangeAmount()).isNull();
        assertThat(totalValue.getChangePercentage()).isNull();
    }

    @Test
    @DisplayName("Should handle single data point in historical data")
    void shouldHandleSingleDataPointInHistory() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency("EUR").build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("10"),
                                new BigDecimal("50"),
                                new BigDecimal("60")));

        List<NetWorth> netWorthHistory =
                List.of(createNetWorthWithDate(LocalDate.now(), new BigDecimal("600")));

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(netWorthService.getNetWorthHistory(
                        eq(userId), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(netWorthHistory);

        // Act
        List<org.openfinance.dto.PortfolioPerformance> result =
                dashboardService.getPortfolioPerformance(userId, 365);

        // Assert
        assertThat(result).hasSize(3);
        org.openfinance.dto.PortfolioPerformance totalValue = result.get(0);
        assertThat(totalValue.getSparklineData()).isEmpty();
        assertThat(totalValue.getChangeAmount()).isNull();
        assertThat(totalValue.getChangePercentage()).isNull();
    }

    @Test
    @DisplayName("Should calculate negative performance when value decreased")
    void shouldCalculateNegativePerformanceWhenValueDecreased() {
        // Arrange
        User user = User.builder().id(userId).username("testuser").baseCurrency("EUR").build();

        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("100"),
                                new BigDecimal("100"),
                                new BigDecimal("80")) // Cost: 10000, Value: 8000, Loss: -2000
                        );

        List<NetWorth> netWorthHistory =
                List.of(
                        createNetWorthWithDate(
                                LocalDate.now().minusDays(30), new BigDecimal("10000")),
                        createNetWorthWithDate(LocalDate.now(), new BigDecimal("8000")));

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(netWorthService.getNetWorthHistory(
                        eq(userId), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(netWorthHistory);

        // Act
        List<org.openfinance.dto.PortfolioPerformance> result =
                dashboardService.getPortfolioPerformance(userId, 365);

        // Assert
        org.openfinance.dto.PortfolioPerformance totalValue = result.get(0);
        assertThat(totalValue.getChangeAmount()).isNull();
        assertThat(totalValue.getChangePercentage()).isNull();

        org.openfinance.dto.PortfolioPerformance unrealizedGain = result.get(1);
        assertThat(unrealizedGain.getCurrentValue()).isEqualByComparingTo(new BigDecimal("-2000"));
        assertThat(unrealizedGain.getChangePercentage())
                .isEqualByComparingTo(new BigDecimal("-20.00"));
    }

    @Test
    @DisplayName("Should throw exception when user ID is null for portfolio performance")
    void shouldThrowExceptionWhenUserIdIsNullForPerformance() {
        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getPortfolioPerformance(null, 365))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("User ID cannot be null");

        verifyNoInteractions(assetRepository, userRepository, netWorthService);
    }

    @Test
    @DisplayName("Should throw exception when user not found for portfolio performance")
    void shouldThrowExceptionWhenUserNotFoundForPerformance() {
        // Arrange
        List<Asset> assets =
                List.of(
                        createAsset(
                                1L,
                                AssetType.STOCK,
                                new BigDecimal("10"),
                                new BigDecimal("50"),
                                new BigDecimal("60")));

        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(assets);
        when(userRepository.findById(userId)).thenReturn(Optional.empty());

        // Act & Assert
        assertThatThrownBy(() -> dashboardService.getPortfolioPerformance(userId, 365))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessage("User not found with ID: " + userId);

        verify(assetRepository).findCurrentHoldingsByUserId(userId);
        verify(userRepository).findById(userId);
    }

    @Test
    @DisplayName(
            "getCashflowSankey populates categoryId on flow nodes; uncategorized nodes get null")
    void getCashflowSankeyPopulatesCategoryId() {
        Category salary = Category.builder().id(5L).name("Salary").isSystem(true).build();
        when(categoryRepository.findById(5L)).thenReturn(Optional.of(salary));
        when(defaultCurrencyProvider.resolve("EUR")).thenReturn("EUR");

        Transaction income =
                Transaction.builder()
                        .userId(userId)
                        .type(TransactionType.INCOME)
                        .amount(new BigDecimal("1000"))
                        .currency("EUR")
                        .categoryId(5L)
                        .isDeleted(false)
                        .date(LocalDate.now())
                        .build();
        Transaction expense =
                Transaction.builder()
                        .userId(userId)
                        .type(TransactionType.EXPENSE)
                        .amount(new BigDecimal("400"))
                        .currency("EUR")
                        .isDeleted(false)
                        .date(LocalDate.now())
                        .build();

        when(transactionRepository.findByUserIdAndDateBetween(
                        eq(userId), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(List.of(income, expense));

        CashflowSankeyDto dto = dashboardService.getCashflowSankey(userId, 30);

        assertThat(dto.getIncomeSources()).hasSize(1);
        assertThat(dto.getIncomeSources().get(0).getCategoryId()).isEqualTo(5L);
        assertThat(dto.getExpenseCategories()).hasSize(1);
        assertThat(dto.getExpenseCategories().get(0).getName()).isEqualTo("Uncategorized");
        assertThat(dto.getExpenseCategories().get(0).getCategoryId()).isNull();
    }

    @Test
    @DisplayName("Allocation shares include assets and debts in the same absolute denominator")
    void allocationSharesMatchTreemapAreas() {
        Account savings = createAccount(1L, "Savings", new BigDecimal("10000"));
        Account card = createAccount(2L, "Credit card", new BigDecimal("-2500"));
        card.setType(AccountType.CREDIT_CARD);
        when(defaultCurrencyProvider.resolve("EUR")).thenReturn("EUR");
        when(accountRepository.findByUserId(userId)).thenReturn(List.of(savings, card));
        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(List.of());
        when(liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId)).thenReturn(List.of());

        List<org.openfinance.dto.NetWorthAllocation> allocations =
                dashboardService.getNetWorthAllocation(userId);
        assertThat(allocations).hasSize(2);
        assertThat(allocations.get(0).getPercentage()).isEqualByComparingTo("80.00");
        assertThat(allocations.get(1).getPercentage()).isEqualByComparingTo("20.00");
        assertThat(allocations.get(1).getIsLiability()).isTrue();
    }

    @Test
    void allocationCountsLockedCashAndItsFundUnitsOnce() {
        Account locked = createAccount(1L, "PEE", new BigDecimal("30"));
        locked.setType(AccountType.LOCKED_SAVINGS);
        Asset fund =
                createAsset(
                        1L,
                        AssetType.MUTUAL_FUND,
                        BigDecimal.ONE,
                        new BigDecimal("70"),
                        new BigDecimal("70"));
        locked.setInstitution(Institution.builder().id(21L).build());
        fund.setSymbol("FUND");
        fund.setAccountId(locked.getId());
        when(defaultCurrencyProvider.resolve("EUR")).thenReturn("EUR");
        when(accountRepository.findByUserId(userId)).thenReturn(List.of(locked));
        when(assetRepository.findCurrentHoldingsByUserId(userId)).thenReturn(List.of(fund));

        assertThat(dashboardService.getNetWorthAllocation(userId))
                .singleElement()
                .satisfies(
                        entry -> {
                            assertThat(entry.getCategory()).isEqualTo("Locked Capital");
                            assertThat(entry.getContributors())
                                    .extracting(
                                            org.openfinance.dto.NetWorthAllocation.Contributor
                                                    ::kind)
                                    .containsExactly(
                                            org.openfinance.dto.NetWorthAllocation.Kind.ACCOUNT,
                                            org.openfinance.dto.NetWorthAllocation.Kind.ASSET);
                            assertThat(entry.getContributors().getFirst().institutionId())
                                    .isEqualTo(21L);
                            assertThat(entry.getContributors().getLast().assetType())
                                    .isEqualTo(AssetType.MUTUAL_FUND);
                            assertThat(entry.getContributors().getLast().symbol())
                                    .isEqualTo("FUND");
                            assertThat(entry.getValue()).isEqualByComparingTo("100");
                        });
    }

    @Test
    void allocationIncludesClosedCashAndHoldingsButExcludesDeletedPositions() {
        Account closed = createAccount(1L, "Closed", new BigDecimal("30"));
        closed.setIsActive(false);
        Account debt = createAccount(2L, "Closed debt", new BigDecimal("-10"));
        debt.setIsActive(false);
        Account deleted = createAccount(3L, "Deleted", new BigDecimal("100"));
        deleted.setIsActive(false);
        deleted.setDeletedDate(LocalDate.now());
        Asset holding =
                createAsset(
                        1L,
                        AssetType.STOCK,
                        BigDecimal.ONE,
                        new BigDecimal("70"),
                        new BigDecimal("70"));
        holding.setAccountId(1L);
        Asset deletedHolding =
                createAsset(
                        2L,
                        AssetType.STOCK,
                        BigDecimal.ONE,
                        new BigDecimal("500"),
                        new BigDecimal("500"));
        deletedHolding.setAccountId(3L);
        when(defaultCurrencyProvider.resolve("EUR")).thenReturn("EUR");
        when(accountRepository.findByUserId(userId)).thenReturn(List.of(closed, debt, deleted));
        when(assetRepository.findCurrentHoldingsByUserId(userId))
                .thenReturn(List.of(holding, deletedHolding));
        assertThat(
                        dashboardService.getNetWorthAllocation(userId).stream()
                                .map(org.openfinance.dto.NetWorthAllocation::getValue)
                                .reduce(BigDecimal.ZERO, BigDecimal::add))
                .isEqualByComparingTo("90");
    }

    @Test
    @DisplayName("Sankey caches translated categories separately by user, period and locale")
    void sankeyCachesTranslatedCategories() {
        Category salary =
                Category.builder()
                        .id(5L)
                        .name("Salary")
                        .nameKey("category.income.salary")
                        .isSystem(true)
                        .build();
        messageSource.addMessage("category.income.salary", Locale.ENGLISH, "Salary");
        messageSource.addMessage("category.income.salary", Locale.FRENCH, "Salaire");
        when(categoryRepository.findById(5L)).thenReturn(Optional.of(salary));
        when(defaultCurrencyProvider.resolve("EUR")).thenReturn("EUR");
        when(transactionRepository.findByUserIdAndDateBetween(
                        eq(userId), any(LocalDate.class), any(LocalDate.class)))
                .thenReturn(
                        List.of(
                                Transaction.builder()
                                        .type(TransactionType.INCOME)
                                        .amount(new BigDecimal("3200"))
                                        .currency("EUR")
                                        .categoryId(5L)
                                        .isDeleted(false)
                                        .date(LocalDate.now())
                                        .build()));
        var previousLocale = LocaleContextHolder.getLocaleContext();
        try (var context = new AnnotationConfigApplicationContext()) {
            context.register(CacheConfig.class);
            context.registerBean(DashboardService.class, () -> dashboardService);
            context.refresh();
            DashboardService cached = context.getBean(DashboardService.class);
            LocaleContextHolder.setLocale(Locale.FRENCH);
            CashflowSankeyDto french = cached.getCashflowSankey(userId, 30);
            assertThat(french.getIncomeSources().getFirst().getName()).isEqualTo("Salaire");
            LocaleContextHolder.setLocale(Locale.ENGLISH);
            assertThat(cached.getCashflowSankey(userId, 30).getIncomeSources().getFirst().getName())
                    .isEqualTo("Salary");
            LocaleContextHolder.setLocale(Locale.FRENCH);
            assertThat(cached.getCashflowSankey(userId, 30)).isSameAs(french);
            assertThat(cached.getCashflowSankey(userId, 7).getPeriod()).isEqualTo(7);
            when(userRepository.findById(2L))
                    .thenReturn(Optional.of(User.builder().id(2L).build()));
            assertThat(cached.getCashflowSankey(2L, 30).getIncomeSources()).isEmpty();
        } finally {
            LocaleContextHolder.setLocaleContext(previousLocale);
        }
    }

    // ==================== Helper Methods ====================

    private Account createAccount(Long id, String name, BigDecimal balance) {
        return Account.builder()
                .id(id)
                .userId(userId)
                .name(name)
                .type(AccountType.CHECKING)
                .balance(balance)
                .currency("EUR")
                .isActive(true)
                .build();
    }

    private Account createAccountWithCurrency(
            Long id, String name, BigDecimal balance, String currency) {
        return Account.builder()
                .id(id)
                .userId(userId)
                .name(name)
                .type(AccountType.CHECKING)
                .balance(balance)
                .currency(currency)
                .isActive(true)
                .build();
    }

    private NetWorth createNetWorth() {
        return NetWorth.builder()
                .id(1L)
                .userId(userId)
                .snapshotDate(LocalDate.now())
                .totalAssets(new BigDecimal("10000"))
                .totalLiabilities(new BigDecimal("2000"))
                .netWorth(new BigDecimal("8000"))
                .currency("EUR")
                .build();
    }

    private Transaction createTransaction(Long id, String description) {
        return Transaction.builder()
                .id(id)
                .userId(userId)
                .accountId(100L)
                .type(TransactionType.EXPENSE)
                .amount(new BigDecimal("100"))
                .currency("EUR")
                .date(LocalDate.now())
                .description(description)
                .isDeleted(false)
                .build();
    }

    private Transaction createTransaction(
            Long id, TransactionType type, BigDecimal amount, boolean isDeleted) {
        return Transaction.builder()
                .id(id)
                .userId(userId)
                .accountId(100L)
                .type(type)
                .amount(amount)
                .currency("EUR")
                .date(LocalDate.now())
                .isDeleted(isDeleted)
                .build();
    }

    private Transaction createTransaction(
            Long id, TransactionType type, BigDecimal amount, boolean isDeleted, Long categoryId) {
        return Transaction.builder()
                .id(id)
                .userId(userId)
                .accountId(100L)
                .type(type)
                .amount(amount)
                .currency("EUR")
                .date(LocalDate.now())
                .categoryId(categoryId)
                .isDeleted(isDeleted)
                .build();
    }

    private Asset createAsset(
            Long id,
            AssetType type,
            BigDecimal quantity,
            BigDecimal purchasePrice,
            BigDecimal currentPrice) {
        return Asset.builder()
                .id(id)
                .userId(userId)
                .type(type)
                .name("Asset_" + id)
                .symbol("SYM" + id)
                .quantity(quantity)
                .purchasePrice(purchasePrice)
                .currentPrice(currentPrice)
                .currency("EUR")
                .build();
    }

    private NetWorth createNetWorthWithDate(LocalDate date, BigDecimal totalAssets) {
        return NetWorth.builder()
                .id(1L)
                .userId(userId)
                .snapshotDate(date)
                .totalAssets(totalAssets)
                .totalLiabilities(BigDecimal.ZERO)
                .netWorth(totalAssets)
                .currency("EUR")
                .build();
    }
}
