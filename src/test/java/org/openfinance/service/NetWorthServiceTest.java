package org.openfinance.service;

import static org.assertj.core.api.Assertions.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicInteger;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.mockito.junit.jupiter.MockitoSettings;
import org.mockito.quality.Strictness;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.NetWorth;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.NetWorthRepository;

/**
 * Unit tests for NetWorthService.
 *
 * <p>Tests cover: - Net worth calculation (assets - liabilities) - Snapshot creation and updates -
 * Historical data retrieval - Monthly change calculation - Edge cases (no data, negative balances,
 * etc.)
 */
@ExtendWith(MockitoExtension.class)
@MockitoSettings(strictness = Strictness.LENIENT)
@DisplayName("NetWorthService Unit Tests")
class NetWorthServiceTest {

    @Test
    @DisplayName("Closing an account preserves its residual cash in net worth")
    void shouldIncludeResidualCashInClosedAccounts() {
        Account closed =
                Account.builder()
                        .id(19L)
                        .userId(testUserId)
                        .name("Closed trading")
                        .currency("EUR")
                        .isActive(false)
                        .balance(new BigDecimal("30.4651395"))
                        .build();
        org.mockito.Mockito.lenient()
                .when(accountRepository.findByUserId(testUserId))
                .thenReturn(List.of(closed));
        assertThat(netWorthService.calculateNetWorth(testUserId, LocalDate.now(), "EUR"))
                .isEqualByComparingTo("30.4651395");
    }

    @Test
    @DisplayName("Closed accounts retain cash, debt and holdings; deleted accounts retain none")
    void closedAndDeletedPositionsAreValuedConsistently() {
        Account cash = createAccount(1L, AccountType.CHECKING, new BigDecimal("30"));
        Account debt = createAccount(2L, AccountType.CREDIT_CARD, new BigDecimal("-10"));
        Account deleted = createAccount(3L, AccountType.CHECKING, new BigDecimal("100"));
        cash.setIsActive(false);
        debt.setIsActive(false);
        deleted.setIsActive(false);
        deleted.setDeletedDate(LocalDate.now());
        when(accountRepository.findByUserId(testUserId)).thenReturn(List.of(cash, debt, deleted));
        when(assetRepository.findByUserId(testUserId))
                .thenReturn(List.of(holding(1L, 1L, "70"), holding(2L, 3L, "500")));
        assertThat(netWorthService.calculateTotalAssets(testUserId, "USD"))
                .isEqualByComparingTo("100");
        deleted.setBalance(new BigDecimal("-100"));
        assertThat(netWorthService.calculateTotalLiabilities(testUserId, "USD"))
                .isEqualByComparingTo("10");
    }

    @Test
    @DisplayName("Historical cash and holdings remain present until the deletion date")
    void historicalPositionsRespectDeletionButNotClosure() {
        LocalDate deletion = LocalDate.of(2025, 1, 15);
        Account closed = createAccount(1L, AccountType.CHECKING, new BigDecimal("30"));
        Account deleted = createAccount(2L, AccountType.CHECKING, new BigDecimal("100"));
        for (Account account : List.of(closed, deleted)) {
            account.setIsActive(false);
            account.setOpeningDate(deletion.minusYears(1));
            account.setOpeningBalance(account.getBalance());
        }
        deleted.setDeletedDate(deletion);
        when(accountRepository.findByUserId(testUserId)).thenReturn(List.of(closed, deleted));
        when(assetRepository.findByUserId(testUserId))
                .thenReturn(List.of(holding(1L, 1L, "70"), holding(2L, 2L, "500")));
        when(netWorthRepository.findByUserIdAndSnapshotDate(any(), any()))
                .thenReturn(Optional.empty());
        assertThat(netWorthService.getAccountBalancesAt(testUserId, deletion.minusDays(1), "USD"))
                .containsKeys(1L, 2L);
        assertThat(netWorthService.getAccountBalancesAt(testUserId, deletion, "USD"))
                .containsOnlyKeys(1L);
        netWorthService.backfillNetWorthHistory(testUserId, deletion.minusDays(1), deletion, "USD");
        org.mockito.ArgumentCaptor<NetWorth> saved =
                org.mockito.ArgumentCaptor.forClass(NetWorth.class);
        verify(netWorthRepository, times(2)).save(saved.capture());
        assertThat(saved.getAllValues().get(0).getNetWorth()).isEqualByComparingTo("700");
        assertThat(saved.getAllValues().get(1).getNetWorth()).isEqualByComparingTo("100");
    }

    private org.openfinance.entity.Asset holding(Long id, Long accountId, String value) {
        return org.openfinance.entity.Asset.builder()
                .id(id)
                .userId(testUserId)
                .accountId(accountId)
                .type(org.openfinance.entity.AssetType.STOCK)
                .currency("USD")
                .quantity(BigDecimal.ONE)
                .purchasePrice(new BigDecimal(value))
                .currentPrice(new BigDecimal(value))
                .build();
    }

    @Mock private org.openfinance.repository.LiabilityTrancheRepository liabilityTrancheRepository;

    @Mock private AccountCurrencyService accountCurrencyService;

    @Mock private NetWorthRepository netWorthRepository;

    @Mock private AccountRepository accountRepository;

    @Mock
    private org.openfinance.repository.AccountStatusHistoryRepository
            accountStatusHistoryRepository;

    @Mock private org.openfinance.repository.AssetRepository assetRepository;

    @Mock private org.openfinance.repository.LiabilityRepository liabilityRepository;

    @Mock private org.openfinance.repository.RealEstateRepository realEstateRepository;

    @Mock
    private org.openfinance.repository.RealEstateValueHistoryRepository
            realEstateValueHistoryRepository;

    @Mock private org.openfinance.security.EncryptionService encryptionService;

    @Mock private ExchangeRateService exchangeRateService;

    @Mock private org.openfinance.repository.TransactionRepository transactionRepository;

    @Mock private OperationHistoryService operationHistoryService;

    @Mock private CurrencyRepository currencyRepository;

    @Mock private DefaultCurrencyProvider defaultCurrencyProvider;

    @Mock private NetWorthSnapshotWriter snapshotWriter;
    @Mock private HistoricalAssetValuationService historicalAssetValuation;
    @Mock private org.openfinance.repository.PhysicalAssetValuationRepository physicalValuations;

    @Mock
    private org.openfinance.repository.PropertyStatusHistoryRepository
            propertyStatusHistoryRepository;

    @InjectMocks private NetWorthService netWorthService;

    private Long testUserId;

    @Test
    @DisplayName("Period changes distinguish missing history from zero wealth")
    void periodChangesWithoutHistoryDoNotInventPercentageGrowth() {
        assertThat(netWorthService.calculateChangeForPeriod(1L, 90))
                .isEqualTo(
                        new NetWorthService.NetWorthChange(
                                BigDecimal.ZERO, BigDecimal.ZERO, false));
        NetWorth latest =
                NetWorth.builder()
                        .userId(1L)
                        .snapshotDate(LocalDate.now())
                        .currency("EUR")
                        .netWorth(new BigDecimal("120"))
                        .totalAssets(new BigDecimal("150"))
                        .totalLiabilities(new BigDecimal("30"))
                        .build();
        when(netWorthRepository.findLatestByUserId(1L)).thenReturn(Optional.of(latest));
        NetWorthService.NetWorthChange result = netWorthService.calculateChangeForPeriod(1L, 90);
        assertThat(result.amount()).isEqualByComparingTo("120");
        assertThat(result.percentage()).isNull();
        assertThat(result.hasComparison()).isFalse();
    }

    @Test
    @DisplayName("Period changes convert historical snapshots without rewriting their currency")
    void periodChangesCompareSnapshotsInTheCurrentReportingCurrency() {
        LocalDate previousDate = LocalDate.now().minusDays(90);
        NetWorth latest =
                NetWorth.builder()
                        .userId(1L)
                        .snapshotDate(LocalDate.now())
                        .currency("EUR")
                        .netWorth(new BigDecimal("120"))
                        .totalAssets(new BigDecimal("150"))
                        .totalLiabilities(new BigDecimal("30"))
                        .build();
        NetWorth previous =
                NetWorth.builder()
                        .userId(1L)
                        .snapshotDate(previousDate)
                        .currency("USD")
                        .netWorth(new BigDecimal("100"))
                        .totalAssets(new BigDecimal("200"))
                        .totalLiabilities(new BigDecimal("100"))
                        .build();
        when(netWorthRepository.findLatestByUserId(1L)).thenReturn(Optional.of(latest));
        when(netWorthRepository.findClosestToDate(1L, previousDate))
                .thenReturn(Optional.of(previous));
        when(exchangeRateService.convert(
                        any(BigDecimal.class), eq("USD"), eq("EUR"), eq(previousDate)))
                .thenAnswer(i -> ((BigDecimal) i.getArgument(0)).multiply(new BigDecimal("0.8")));
        NetWorthService.NetWorthChange result = netWorthService.calculateChangeForPeriod(1L, 90);
        assertThat(result.amount()).isEqualByComparingTo("40");
        assertThat(result.percentage()).isEqualByComparingTo("50");
        assertThat(result.hasComparison()).isTrue();
        assertThat(previous.getCurrency()).isEqualTo("USD");
        assertThat(previous.getNetWorth()).isEqualByComparingTo("100");
    }

    private LocalDate testDate;

    @Test
    void missingRateCannotWriteACurrentOrHistoricalSnapshot() {
        Account foreign = createAccount(100L, AccountType.CHECKING, new BigDecimal("100000"));
        foreign.setCurrency("JPY");
        foreign.setOpeningDate(testDate.minusMonths(1));
        when(accountRepository.findByUserId(testUserId)).thenReturn(List.of(foreign));
        when(accountRepository.findByUserId(testUserId)).thenReturn(List.of(foreign));
        doThrow(new IllegalStateException("Unavailable provider"))
                .when(exchangeRateService)
                .convert(any(BigDecimal.class), eq("JPY"), eq("EUR"));
        doThrow(new IllegalStateException("Unavailable provider"))
                .when(exchangeRateService)
                .convert(any(BigDecimal.class), eq("JPY"), eq("EUR"), any(LocalDate.class));

        assertThatThrownBy(() -> netWorthService.saveNetWorthSnapshot(testUserId, testDate, "EUR"))
                .isInstanceOf(org.openfinance.exception.ExchangeRateUnavailableException.class);
        assertThatThrownBy(
                        () ->
                                netWorthService.backfillNetWorthHistory(
                                        testUserId, testDate, testDate, "EUR", true))
                .isInstanceOf(org.openfinance.exception.ExchangeRateUnavailableException.class);
        verify(snapshotWriter, never()).upsert(any(), any(), any(), any(), any(), any(), any());
        verify(netWorthRepository, never()).save(any());
    }

    @Test
    void missingPropertyRateCannotBeSwallowedAsZeroValue() {
        when(realEstateRepository.findByUserIdAndIsActive(testUserId, true))
                .thenReturn(
                        List.of(
                                org.openfinance.entity.RealEstateProperty.builder()
                                        .id(1L)
                                        .userId(testUserId)
                                        .currentValue("100000")
                                        .currency("JPY")
                                        .build()));
        doThrow(new IllegalStateException("Unavailable provider"))
                .when(exchangeRateService)
                .convert(any(BigDecimal.class), eq("JPY"), eq("EUR"));
        assertThatThrownBy(() -> netWorthService.calculateTotalAssets(testUserId, "EUR"))
                .isInstanceOf(org.openfinance.exception.ExchangeRateUnavailableException.class);
    }

    @BeforeEach
    void setUp() {
        org.mockito.Mockito.lenient()
                .when(snapshotWriter.saveReconstructed(any(), any()))
                .thenAnswer(call -> netWorthRepository.save(call.getArgument(1)));
        org.mockito.Mockito.lenient()
                .when(snapshotWriter.deleteRange(any(), any(), any()))
                .thenAnswer(
                        call ->
                                netWorthRepository.deleteByUserIdAndSnapshotDateBetween(
                                        call.getArgument(0),
                                        call.getArgument(1),
                                        call.getArgument(2)));
        org.mockito.Mockito.lenient()
                .when(historicalAssetValuation.valueAt(any(), any(), any(), any()))
                .thenAnswer(
                        call -> {
                            org.openfinance.entity.Asset asset = call.getArgument(0);
                            return asset.getQuantity().multiply(asset.getPurchasePrice());
                        });

        org.mockito.Mockito.lenient()
                .when(accountCurrencyService.historicalPosition(any(), any(), any(), any()))
                .thenAnswer(
                        i ->
                                new AccountCurrencyService.Position(
                                        i.getArgument(1),
                                        ((org.openfinance.entity.Account) i.getArgument(0))
                                                .getCurrency()));
        org.mockito.Mockito.lenient()
                .when(exchangeRateService.convert(any(BigDecimal.class), any(), any(), any()))
                .thenAnswer(i -> i.getArgument(0));

        testUserId = 1L;
        testDate = LocalDate.of(2026, 1, 31);

        // Mock empty lists by default to prevent NullPointerException
        when(assetRepository.findByUserId(any())).thenReturn(java.util.Collections.emptyList());
        when(liabilityRepository.findByUserIdOrderByCreatedAtDesc(any()))
                .thenReturn(java.util.Collections.emptyList());
        when(realEstateRepository.findByUserIdAndIsActive(any(), eq(true)))
                .thenReturn(java.util.Collections.emptyList());
        // Mock exchange rate service to return amount unchanged (identity conversion)
        when(exchangeRateService.convert(any(BigDecimal.class), any(), any()))
                .thenAnswer(invocation -> invocation.getArgument(0));
        org.openfinance.testutil.DefaultCurrencyProviderMocks.stub(defaultCurrencyProvider);

        // The actual persistence now lives in NetWorthSnapshotWriter. By default, rebuild the
        // returned snapshot from the pre-computed totals the service passes in, so assertions on
        // the returned entity still reflect the real calculation flowing into the write.
        when(snapshotWriter.upsert(any(), any(), any(), any(), any(), any(), any()))
                .thenAnswer(
                        inv ->
                                NetWorth.builder()
                                        .id(1L)
                                        .userId(inv.getArgument(0))
                                        .snapshotDate(inv.getArgument(1))
                                        .currency(inv.getArgument(2))
                                        .totalAssets(inv.getArgument(3))
                                        .totalLiabilities(inv.getArgument(4))
                                        .netWorth(inv.getArgument(5))
                                        .currencyId(inv.getArgument(6))
                                        .build());
    }

    // ==================== calculateNetWorth Tests ====================

    @Test
    @DisplayName("Should calculate net worth with positive account balances")
    void shouldCalculateNetWorthWithPositiveBalances() {
        // Arrange
        List<Account> accounts =
                List.of(
                        createAccount(100L, AccountType.CHECKING, new BigDecimal("1000.00")),
                        createAccount(101L, AccountType.SAVINGS, new BigDecimal("5000.00")),
                        createAccount(102L, AccountType.INVESTMENT, new BigDecimal("10000.00")));

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);

        // Act
        BigDecimal netWorth = netWorthService.calculateNetWorth(testUserId, testDate);

        // Assert
        assertThat(netWorth).isEqualByComparingTo(new BigDecimal("16000.00"));
        verify(accountRepository, times(2)).findByUserId(testUserId);
    }

    @Test
    @DisplayName("Should calculate net worth with mixed positive and negative balances")
    void shouldCalculateNetWorthWithMixedBalances() {
        // Arrange
        List<Account> accounts =
                List.of(
                        createAccount(100L, AccountType.CHECKING, new BigDecimal("2000.00")),
                        createAccount(101L, AccountType.SAVINGS, new BigDecimal("8000.00")),
                        createAccount(
                                102L, AccountType.CREDIT_CARD, new BigDecimal("-1500.00")), // Debt
                        createAccount(
                                103L, AccountType.CREDIT_CARD, new BigDecimal("-500.00")) // Debt
                        );

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);

        // Act
        BigDecimal netWorth = netWorthService.calculateNetWorth(testUserId, testDate);

        // Assert: (2000 + 8000) - (1500 + 500) = 8000
        assertThat(netWorth).isEqualByComparingTo(new BigDecimal("8000.00"));
    }

    @Test
    @DisplayName("Should calculate net worth as zero when no accounts exist")
    void shouldCalculateZeroNetWorthWhenNoAccounts() {
        // Arrange
        when(accountRepository.findByUserId(testUserId)).thenReturn(List.of());

        // Act
        BigDecimal netWorth = netWorthService.calculateNetWorth(testUserId, testDate);

        // Assert
        assertThat(netWorth).isEqualByComparingTo(BigDecimal.ZERO);
    }

    @Test
    @DisplayName("Should calculate negative net worth when liabilities exceed assets")
    void shouldCalculateNegativeNetWorth() {
        // Arrange
        List<Account> accounts =
                List.of(
                        createAccount(100L, AccountType.CHECKING, new BigDecimal("500.00")),
                        createAccount(101L, AccountType.CREDIT_CARD, new BigDecimal("-3000.00")));

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);

        // Act
        BigDecimal netWorth = netWorthService.calculateNetWorth(testUserId, testDate);

        // Assert: 500 - 3000 = -2500
        assertThat(netWorth).isEqualByComparingTo(new BigDecimal("-2500.00"));
    }

    @Test
    @DisplayName("Should throw exception when userId is null")
    void shouldThrowExceptionWhenUserIdIsNull() {
        // Act & Assert
        assertThatThrownBy(() -> netWorthService.calculateNetWorth(null, testDate))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("User ID cannot be null");
    }

    @Test
    @DisplayName("Should throw exception when date is null")
    void shouldThrowExceptionWhenDateIsNull() {
        // Act & Assert
        assertThatThrownBy(() -> netWorthService.calculateNetWorth(testUserId, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Date cannot be null");
    }

    // ==================== calculateTotalAssets Tests ====================

    @Test
    @DisplayName("Should calculate total assets from positive balances only")
    void shouldCalculateTotalAssetsFromPositiveBalances() {
        // Arrange
        List<Account> accounts =
                List.of(
                        createAccount(100L, AccountType.CHECKING, new BigDecimal("1500.00")),
                        createAccount(101L, AccountType.SAVINGS, new BigDecimal("3500.00")),
                        createAccount(
                                102L,
                                AccountType.CREDIT_CARD,
                                new BigDecimal("-1000.00")) // Should be excluded
                        );

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);

        // Act
        BigDecimal totalAssets = netWorthService.calculateTotalAssets(testUserId);

        // Assert: Only 1500 + 3500 = 5000 (negative balance excluded)
        assertThat(totalAssets).isEqualByComparingTo(new BigDecimal("5000.00"));
    }

    // ==================== calculateTotalLiabilities Tests ====================

    @Test
    @DisplayName("Should calculate total liabilities from negative balances")
    void shouldCalculateTotalLiabilitiesFromNegativeBalances() {
        // Arrange
        List<Account> accounts =
                List.of(
                        createAccount(
                                100L,
                                AccountType.CHECKING,
                                new BigDecimal("2000.00")), // Should be excluded
                        createAccount(101L, AccountType.CREDIT_CARD, new BigDecimal("-1200.00")),
                        createAccount(102L, AccountType.CREDIT_CARD, new BigDecimal("-800.00")));

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);

        // Act
        BigDecimal totalLiabilities = netWorthService.calculateTotalLiabilities(testUserId);

        // Assert: 1200 + 800 = 2000 (converted to positive)
        assertThat(totalLiabilities).isEqualByComparingTo(new BigDecimal("2000.00"));
    }

    @Test
    @DisplayName("Should calculate zero liabilities when no negative balances exist")
    void shouldCalculateZeroLiabilitiesWhenNoNegativeBalances() {
        // Arrange
        List<Account> accounts =
                List.of(
                        createAccount(100L, AccountType.CHECKING, new BigDecimal("1000.00")),
                        createAccount(101L, AccountType.SAVINGS, new BigDecimal("5000.00")));

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);

        // Act
        BigDecimal totalLiabilities = netWorthService.calculateTotalLiabilities(testUserId);

        // Assert
        assertThat(totalLiabilities).isEqualByComparingTo(BigDecimal.ZERO);
    }

    // ==================== saveNetWorthSnapshot Tests ====================

    @Test
    @DisplayName("Should create new snapshot when none exists for date")
    void shouldCreateNewSnapshotWhenNoneExists() {
        // Arrange
        List<Account> accounts =
                List.of(createAccount(100L, AccountType.CHECKING, new BigDecimal("5000.00")));

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);
        when(netWorthRepository.findByUserIdAndSnapshotDate(testUserId, testDate))
                .thenReturn(Optional.empty());

        // Act
        NetWorth result = netWorthService.saveNetWorthSnapshot(testUserId, testDate);

        // Assert
        assertThat(result).isNotNull();
        assertThat(result.getUserId()).isEqualTo(testUserId);
        assertThat(result.getSnapshotDate()).isEqualTo(testDate);
        assertThat(result.getTotalAssets()).isEqualByComparingTo(new BigDecimal("5000.00"));
        assertThat(result.getTotalLiabilities()).isEqualByComparingTo(BigDecimal.ZERO);
        assertThat(result.getNetWorth()).isEqualByComparingTo(new BigDecimal("5000.00"));

        // The computed totals must be handed to the writer for persistence.
        verify(snapshotWriter)
                .upsert(
                        eq(testUserId),
                        eq(testDate),
                        any(),
                        argThat(a -> a.compareTo(new BigDecimal("5000.00")) == 0),
                        argThat(l -> l.compareTo(BigDecimal.ZERO) == 0),
                        argThat(n -> n.compareTo(new BigDecimal("5000.00")) == 0),
                        any());
    }

    @Test
    @DisplayName("Concurrent saves for the same user/date must insert exactly one snapshot")
    void concurrentSnapshotSavesShouldNotDoubleInsert() throws Exception {
        // Arrange - a stateful stand-in for the DB row guarded by the (user_id, snapshot_date)
        // unique index. A deliberate delay inside the writer widens the check-then-act window so an
        // unsynchronized read-modify-write would reliably double-insert; the per-user lock in
        // saveNetWorthSnapshot must prevent it.
        AtomicReference<NetWorth> storedRow = new AtomicReference<>();
        AtomicLong idSequence = new AtomicLong();
        AtomicInteger insertCount = new AtomicInteger();

        when(snapshotWriter.upsert(eq(testUserId), eq(testDate), any(), any(), any(), any(), any()))
                .thenAnswer(
                        inv -> {
                            Thread.sleep(100);
                            NetWorth existing = storedRow.get();
                            if (existing != null) {
                                storedRow.set(existing);
                                return existing;
                            }
                            NetWorth created =
                                    NetWorth.builder()
                                            .id(idSequence.incrementAndGet())
                                            .userId(inv.getArgument(0))
                                            .snapshotDate(inv.getArgument(1))
                                            .currency(inv.getArgument(2))
                                            .totalAssets(inv.getArgument(3))
                                            .totalLiabilities(inv.getArgument(4))
                                            .netWorth(inv.getArgument(5))
                                            .build();
                            insertCount.incrementAndGet();
                            storedRow.set(created);
                            return created;
                        });

        int threadCount = 2;
        ExecutorService pool = Executors.newFixedThreadPool(threadCount);
        CountDownLatch start = new CountDownLatch(1);
        List<Future<?>> futures = new ArrayList<>();

        // Act - fire both saves at once for the same user and date.
        for (int i = 0; i < threadCount; i++) {
            futures.add(
                    pool.submit(
                            () -> {
                                start.await();
                                return netWorthService.saveNetWorthSnapshot(
                                        testUserId, testDate, "EUR");
                            }));
        }
        start.countDown();
        for (Future<?> f : futures) {
            f.get();
        }
        pool.shutdownNow();

        // Assert - exactly one INSERT; the second caller must observe the first row and update it.
        assertThat(insertCount.get()).isEqualTo(1);
    }

    @Test
    @DisplayName("Should update existing snapshot when one exists for date")
    void shouldUpdateExistingSnapshotWhenExists() {
        // Arrange
        List<Account> accounts =
                List.of(createAccount(100L, AccountType.CHECKING, new BigDecimal("7000.00")));

        NetWorth existingSnapshot =
                createNetWorth(
                        1L,
                        testUserId,
                        testDate,
                        new BigDecimal("5000.00"),
                        BigDecimal.ZERO,
                        new BigDecimal("5000.00"));

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);
        when(netWorthRepository.findByUserIdAndSnapshotDate(testUserId, testDate))
                .thenReturn(Optional.of(existingSnapshot));

        // Act
        NetWorth result = netWorthService.saveNetWorthSnapshot(testUserId, testDate);

        // Assert
        assertThat(result).isNotNull();
        assertThat(result.getId()).isEqualTo(1L); // Same ID (updated, not created)
        assertThat(result.getNetWorth()).isEqualByComparingTo(new BigDecimal("7000.00"));

        // Recomputed totals are handed to the writer, which owns the update.
        verify(snapshotWriter)
                .upsert(
                        eq(testUserId),
                        eq(testDate),
                        any(),
                        argThat(a -> a.compareTo(new BigDecimal("7000.00")) == 0),
                        argThat(l -> l.compareTo(BigDecimal.ZERO) == 0),
                        argThat(n -> n.compareTo(new BigDecimal("7000.00")) == 0),
                        any());
    }

    @Test
    @DisplayName("Should save snapshot for current date when date not specified")
    void shouldSaveSnapshotForCurrentDate() {
        // Arrange
        LocalDate today = LocalDate.now();
        List<Account> accounts =
                List.of(createAccount(100L, AccountType.CHECKING, new BigDecimal("3000.00")));

        when(accountRepository.findByUserId(testUserId)).thenReturn(accounts);
        when(netWorthRepository.findByUserIdAndSnapshotDate(eq(testUserId), any(LocalDate.class)))
                .thenReturn(Optional.empty());

        // Act
        NetWorth result = netWorthService.saveNetWorthSnapshot(testUserId);

        // Assert
        assertThat(result).isNotNull();
        assertThat(result.getSnapshotDate()).isEqualTo(today);
        verify(snapshotWriter).upsert(eq(testUserId), eq(today), any(), any(), any(), any(), any());
    }

    // ==================== getNetWorthHistory Tests ====================

    @Test
    @DisplayName("Should retrieve net worth history for date range")
    void shouldRetrieveNetWorthHistoryForDateRange() {
        // Arrange
        LocalDate startDate = LocalDate.of(2026, 1, 1);
        LocalDate endDate = LocalDate.of(2026, 1, 31);

        List<NetWorth> history =
                List.of(
                        createNetWorth(
                                1L,
                                testUserId,
                                LocalDate.of(2026, 1, 1),
                                new BigDecimal("5000.00"),
                                BigDecimal.ZERO,
                                new BigDecimal("5000.00")),
                        createNetWorth(
                                2L,
                                testUserId,
                                LocalDate.of(2026, 1, 15),
                                new BigDecimal("6000.00"),
                                BigDecimal.ZERO,
                                new BigDecimal("6000.00")),
                        createNetWorth(
                                3L,
                                testUserId,
                                LocalDate.of(2026, 1, 31),
                                new BigDecimal("7000.00"),
                                BigDecimal.ZERO,
                                new BigDecimal("7000.00")));

        when(netWorthRepository.findByUserIdAndDateRange(testUserId, startDate, endDate))
                .thenReturn(history);

        // Act
        List<NetWorth> result = netWorthService.getNetWorthHistory(testUserId, startDate, endDate);

        // Assert
        assertThat(result).hasSize(3);
        assertThat(result.get(0).getSnapshotDate()).isEqualTo(LocalDate.of(2026, 1, 1));
        assertThat(result.get(1).getSnapshotDate()).isEqualTo(LocalDate.of(2026, 1, 15));
        assertThat(result.get(2).getSnapshotDate()).isEqualTo(LocalDate.of(2026, 1, 31));

        verify(netWorthRepository).findByUserIdAndDateRange(testUserId, startDate, endDate);
    }

    @Test
    @DisplayName("Should throw exception when start date is after end date")
    void shouldThrowExceptionWhenStartDateIsAfterEndDate() {
        // Arrange
        LocalDate startDate = LocalDate.of(2026, 2, 1);
        LocalDate endDate = LocalDate.of(2026, 1, 1);

        // Act & Assert
        assertThatThrownBy(() -> netWorthService.getNetWorthHistory(testUserId, startDate, endDate))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Start date must be before or equal to end date");
    }

    // ==================== getLatestNetWorth Tests ====================

    @Test
    @DisplayName("Should retrieve latest net worth snapshot")
    void shouldRetrieveLatestNetWorth() {
        // Arrange
        NetWorth latestSnapshot =
                createNetWorth(
                        5L,
                        testUserId,
                        testDate,
                        new BigDecimal("10000.00"),
                        new BigDecimal("2000.00"),
                        new BigDecimal("8000.00"));

        when(netWorthRepository.findLatestByUserId(testUserId))
                .thenReturn(Optional.of(latestSnapshot));

        // Act
        Optional<NetWorth> result = netWorthService.getLatestNetWorth(testUserId);

        // Assert
        assertThat(result).isPresent();
        assertThat(result.get().getId()).isEqualTo(5L);
        assertThat(result.get().getNetWorth()).isEqualByComparingTo(new BigDecimal("8000.00"));

        verify(netWorthRepository).findLatestByUserId(testUserId);
    }

    @Test
    @DisplayName("Should return empty when no snapshots exist")
    void shouldReturnEmptyWhenNoSnapshotsExist() {
        // Arrange
        when(netWorthRepository.findLatestByUserId(testUserId)).thenReturn(Optional.empty());

        // Act
        Optional<NetWorth> result = netWorthService.getLatestNetWorth(testUserId);

        // Assert
        assertThat(result).isEmpty();
    }

    // ==================== calculateMonthlyChange Tests ====================

    @Test
    @DisplayName("Should calculate monthly change with positive growth")
    void shouldCalculateMonthlyChangeWithPositiveGrowth() {
        // Arrange
        NetWorth currentSnapshot =
                createNetWorth(
                        2L,
                        testUserId,
                        testDate,
                        new BigDecimal("12000.00"),
                        BigDecimal.ZERO,
                        new BigDecimal("12000.00"));
        NetWorth previousSnapshot =
                createNetWorth(
                        1L,
                        testUserId,
                        testDate.minusMonths(1),
                        new BigDecimal("10000.00"),
                        BigDecimal.ZERO,
                        new BigDecimal("10000.00"));

        when(netWorthRepository.findLatestByUserId(testUserId))
                .thenReturn(Optional.of(currentSnapshot));
        when(netWorthRepository.findClosestToDate(eq(testUserId), any(LocalDate.class)))
                .thenReturn(Optional.of(previousSnapshot));

        // Act
        NetWorthService.NetWorthChange change = netWorthService.calculateMonthlyChange(testUserId);

        // Assert: 12000 - 10000 = 2000 (+20%)
        assertThat(change.amount()).isEqualByComparingTo(new BigDecimal("2000.00"));
        assertThat(change.percentage()).isEqualByComparingTo(new BigDecimal("20.00"));
    }

    @Test
    @DisplayName("Should calculate monthly change with negative growth")
    void shouldCalculateMonthlyChangeWithNegativeGrowth() {
        // Arrange
        NetWorth currentSnapshot =
                createNetWorth(
                        2L,
                        testUserId,
                        testDate,
                        new BigDecimal("8000.00"),
                        BigDecimal.ZERO,
                        new BigDecimal("8000.00"));
        NetWorth previousSnapshot =
                createNetWorth(
                        1L,
                        testUserId,
                        testDate.minusMonths(1),
                        new BigDecimal("10000.00"),
                        BigDecimal.ZERO,
                        new BigDecimal("10000.00"));

        when(netWorthRepository.findLatestByUserId(testUserId))
                .thenReturn(Optional.of(currentSnapshot));
        when(netWorthRepository.findClosestToDate(eq(testUserId), any(LocalDate.class)))
                .thenReturn(Optional.of(previousSnapshot));

        // Act
        NetWorthService.NetWorthChange change = netWorthService.calculateMonthlyChange(testUserId);

        // Assert: 8000 - 10000 = -2000 (-20%)
        assertThat(change.amount()).isEqualByComparingTo(new BigDecimal("-2000.00"));
        assertThat(change.percentage()).isEqualByComparingTo(new BigDecimal("-20.00"));
    }

    @Test
    @DisplayName("Should return zero change when no current snapshot exists")
    void shouldReturnZeroChangeWhenNoCurrentSnapshot() {
        // Arrange
        when(netWorthRepository.findLatestByUserId(testUserId)).thenReturn(Optional.empty());

        // Act
        NetWorthService.NetWorthChange change = netWorthService.calculateMonthlyChange(testUserId);

        // Assert: no current data → no comparison
        assertThat(change.hasComparison()).isFalse();
        assertThat(change.amount()).isEqualByComparingTo(BigDecimal.ZERO);
    }

    @Test
    @DisplayName("Should return zero change when no previous snapshot exists")
    void shouldReturnZeroChangeWhenNoPreviousSnapshot() {
        // Arrange
        NetWorth currentSnapshot =
                createNetWorth(
                        1L,
                        testUserId,
                        testDate,
                        new BigDecimal("10000.00"),
                        BigDecimal.ZERO,
                        new BigDecimal("10000.00"));

        when(netWorthRepository.findLatestByUserId(testUserId))
                .thenReturn(Optional.of(currentSnapshot));
        when(netWorthRepository.findClosestToDate(eq(testUserId), any(LocalDate.class)))
                .thenReturn(Optional.empty());

        // Act
        NetWorthService.NetWorthChange change = netWorthService.calculateMonthlyChange(testUserId);

        // Assert: When no previous data, hasComparison=false, percentage is null,
        // amount=current net worth
        assertThat(change.hasComparison()).isFalse();
        assertThat(change.percentage()).isNull();
        assertThat(change.amount()).isEqualByComparingTo(new BigDecimal("10000.00"));
    }

    // ==================== cleanupOldSnapshots Tests ====================

    @Test
    @DisplayName("Should cleanup old snapshots beyond retention period")
    void shouldCleanupOldSnapshotsBeyondRetentionPeriod() {
        // Arrange
        int retentionDays = 730; // 2 years
        when(netWorthRepository.deleteByUserIdAndSnapshotDateBefore(
                        eq(testUserId), any(LocalDate.class)))
                .thenReturn(15);

        // Act
        int deletedCount = netWorthService.cleanupOldSnapshots(testUserId, retentionDays);

        // Assert
        assertThat(deletedCount).isEqualTo(15);
        verify(netWorthRepository)
                .deleteByUserIdAndSnapshotDateBefore(eq(testUserId), any(LocalDate.class));
    }

    @Test
    @DisplayName("Should throw exception when retention days is negative")
    void shouldThrowExceptionWhenRetentionDaysIsNegative() {
        // Act & Assert
        assertThatThrownBy(() -> netWorthService.cleanupOldSnapshots(testUserId, -10))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Retention days must be non-negative");
    }

    // ==================== Helper Methods ====================

    private Account createAccount(Long id, AccountType type, BigDecimal balance) {
        return Account.builder()
                .id(id)
                .userId(testUserId)
                .name("Account " + id)
                .type(type)
                .currency("EUR")
                .balance(balance)
                .isActive(true)
                .build();
    }

    private NetWorth createNetWorth(
            Long id,
            Long userId,
            LocalDate date,
            BigDecimal totalAssets,
            BigDecimal totalLiabilities,
            BigDecimal netWorth) {
        return NetWorth.builder()
                .id(id)
                .userId(userId)
                .snapshotDate(date)
                .totalAssets(totalAssets)
                .totalLiabilities(totalLiabilities)
                .netWorth(netWorth)
                .currency("EUR")
                .build();
    }
}
