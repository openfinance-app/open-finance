package org.openfinance.service;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.entity.Account;
import org.openfinance.entity.Asset;
import org.openfinance.entity.Liability;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.NetWorth;
import org.openfinance.entity.PhysicalAssetValuation;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.RealEstateValueHistory;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.ExchangeRateUnavailableException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.NetWorthRepository;
import org.openfinance.repository.PhysicalAssetValuationRepository;
import org.openfinance.repository.RealEstateValueHistoryRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.util.AccountValuation;
import org.openfinance.util.PhysicalAssetTimeline;
import org.openfinance.util.PropertyValuationHistory;
import org.openfinance.util.ReportingClock;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service for calculating and managing net worth snapshots.
 *
 * <p>This service handles:
 *
 * <ul>
 *   <li>Calculating total assets from account balances, Asset entities, and Real Estate properties
 *   <li>Calculating total liabilities from debt accounts and Liability entities
 *   <li>Creating daily net worth snapshots
 *   <li>Retrieving historical net worth data for trend analysis
 * </ul>
 *
 * <p><strong>Net Worth Calculation:</strong>
 *
 * <pre>
 * Net Worth = Total Assets - Total Liabilities
 *
 * Total Assets = Sum of positive account balances + Asset entity values + Real Estate property values
 * Total Liabilities = Absolute value of negative account balances + Liability entity balances
 * </pre>
 *
 * <p><strong>Multi-Currency Handling:</strong> This service supports multi-currency conversions
 * using exchange rates from {@link ExchangeRateService}. All amounts are converted to a specified
 * base currency (default: USD) before aggregation. If conversion fails, the original amount is used
 * with a warning logged.
 *
 * <p><strong>Encryption Note:</strong> Liability balances and real estate property values are
 * encrypted. During snapshot creation, the service requires an encryption key to decrypt these
 * values. Snapshots store the calculated totals unencrypted for historical tracking.
 *
 * <p>Requirements: REQ-2.5.1 (Net Worth Calculation), REQ-2.5.2 (Historical Tracking), REQ-6.1.7
 * (Include Liabilities), REQ-2.16.3 (Include Real Estate in Net Worth)
 *
 * @author Open-Finance Development Team
 * @since 1.0
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class NetWorthService {

    private final NetWorthRepository netWorthRepository;
    private final AccountRepository accountRepository;
    private final CurrencyRepository currencyRepository;
    private final AssetRepository assetRepository;
    private final LiabilityRepository liabilityRepository;
    private final org.openfinance.repository.RealEstateRepository realEstateRepository;
    private final RealEstateValueHistoryRepository realEstateValueHistoryRepository;
    private final org.openfinance.repository.PropertyStatusHistoryRepository
            propertyStatusHistoryRepository;
    private final org.openfinance.security.EncryptionService encryptionService;
    private final ExchangeRateService exchangeRateService;
    private final AccountCurrencyService accountCurrencyService;
    private final TransactionRepository transactionRepository;
    private final org.openfinance.repository.LiabilityTrancheRepository liabilityTrancheRepository;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final NetWorthSnapshotWriter snapshotWriter;
    private final HistoricalAssetValuationService historicalAssetValuation;
    private final PhysicalAssetValuationRepository physicalValuations;

    /**
     * Per-user monitors serializing the read-modify-write in {@link #saveNetWorthSnapshot} so two
     * concurrent callers (e.g. the daily scheduler and a manual dashboard refresh) cannot both read
     * "no snapshot" and both INSERT, which would otherwise violate the {@code (user_id,
     * snapshot_date)} unique index. In-process locking is sufficient for this single-instance
     * SQLite deployment. The map is bounded by the number of distinct users.
     */
    private final ConcurrentHashMap<Long, Object> snapshotLocks = new ConcurrentHashMap<>();

    /**
     * Calculates the current net worth for a user (backward compatibility - defaults to USD).
     *
     * <p>Calculation:
     *
     * <ol>
     *   <li>Sum all active account balances (assets)
     *   <li>Sum all liabilities (debt accounts only - Liability entities not included)
     *   <li>Net Worth = Assets - Liabilities
     * </ol>
     *
     * <p><strong>Note:</strong> This method does NOT include Liability entities. Use {@link
     * #calculateNetWorth(Long, LocalDate, SecretKey, String)} when encryption key is available.
     *
     * <p>Requirement REQ-2.5.1: Calculate net worth from accounts and assets
     *
     * @param userId the user ID
     * @param date the date for the calculation (typically today)
     * @return calculated net worth in USD
     */
    public BigDecimal calculateNetWorth(Long userId, LocalDate date) {
        return calculateNetWorth(userId, date, defaultCurrencyProvider.resolveForUser(userId));
    }

    /**
     * Calculates the current net worth for a user in a specified base currency.
     *
     * <p>Calculation:
     *
     * <ol>
     *   <li>Sum all active account balances (assets), converting to base currency
     *   <li>Sum all liabilities (debt accounts only - Liability entities not included)
     *   <li>Net Worth = Assets - Liabilities
     * </ol>
     *
     * <p><strong>Note:</strong> This method does NOT include Liability entities. Use {@link
     * #calculateNetWorth(Long, LocalDate, SecretKey, String)} when encryption key is available.
     *
     * <p>Requirement REQ-2.5.1: Calculate net worth from accounts and assets
     *
     * <p>Requirement REQ-6.2: Multi-currency support with exchange rate conversion
     *
     * @param userId the user ID
     * @param date the date for the calculation (typically today)
     * @param baseCurrency the base currency for net worth calculation (e.g., "USD", "EUR")
     * @return calculated net worth in the specified base currency
     */
    public BigDecimal calculateNetWorth(Long userId, LocalDate date, String baseCurrency) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (date == null) {
            throw new IllegalArgumentException("Date cannot be null");
        }
        if (baseCurrency == null || baseCurrency.isBlank()) {
            throw new IllegalArgumentException("Base currency cannot be null or blank");
        }

        log.debug("Calculating net worth for user {} on date {} in {}", userId, date, baseCurrency);

        BigDecimal totalAssets = calculateTotalAssets(userId, baseCurrency);
        BigDecimal totalLiabilities = calculateTotalLiabilities(userId, baseCurrency);

        // Net worth = assets - liabilities
        BigDecimal netWorth = totalAssets.subtract(totalLiabilities);

        log.debug(
                "Net worth calculated: totalAssets={} {}, totalLiabilities={} {}, netWorth={} {}",
                totalAssets,
                baseCurrency,
                totalLiabilities,
                baseCurrency,
                netWorth,
                baseCurrency);

        return netWorth;
    }

    /**
     * Calculates total assets for a user (defaults to USD).
     *
     * @param userId the user ID
     * @return total assets in USD
     */
    public BigDecimal calculateTotalAssets(Long userId) {
        return calculateTotalAssets(userId, defaultCurrencyProvider.resolveForUser(userId));
    }

    /**
     * Calculates total assets for a user in a specified base currency, including Real Estate
     * properties.
     *
     * <p>Includes:
     *
     * <ol>
     *   <li>Active account balances (positive balances only), converted to base currency
     *   <li>Active Real Estate property current values (decrypted using encryption key), converted
     *       to base currency
     * </ol>
     *
     * <p>Requirement REQ-2.16.3: Include real estate properties in net worth calculation
     *
     * <p>Requirement REQ-6.2: Multi-currency support with exchange rate conversion
     *
     * @param userId the user ID
     * @param baseCurrency the base currency for calculation (e.g., "USD", "EUR")
     * @return total assets in the specified base currency
     */
    public BigDecimal calculateTotalAssets(Long userId, String baseCurrency) {
        // Calculate account balances (already converted to base currency)
        List<Account> accounts = accountRepository.findByUserId(userId);
        Set<Long> excludedAccounts =
                AccountValuation.excludedAccountIds(accounts, ReportingClock.today());

        BigDecimal accountAssets =
                accounts.stream()
                        .filter(account -> !excludedAccounts.contains(account.getId()))
                        .filter(account -> account.getBalance().compareTo(BigDecimal.ZERO) > 0)
                        .map(
                                account ->
                                        convertToBaseCurrency(
                                                account.getBalance(),
                                                account.getCurrency(),
                                                baseCurrency))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        // REAL_ESTATE-type Asset rows are excluded unconditionally and deliberately: each
        // RealEstateProperty is mirrored by a REAL_ESTATE asset row (created by RealEstateService)
        // whose value is the same property already counted from the real_estate repository below —
        // including it would double-count the property in total assets.
        BigDecimal investmentAssets =
                assetRepository.findByUserId(userId).stream()
                        .filter(asset -> !excludedAccounts.contains(asset.getAccountId()))
                        .filter(asset -> asset.getSoldDate() == null)
                        .filter(
                                asset ->
                                        asset.getAcquisitionType()
                                                != org.openfinance.entity.AcquisitionType.PLANNED)
                        .filter(
                                asset ->
                                        asset.getType()
                                                != org.openfinance.entity.AssetType.REAL_ESTATE)
                        .map(
                                asset ->
                                        convertToBaseCurrency(
                                                asset.getTotalValue(),
                                                asset.getCurrency(),
                                                baseCurrency))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        // Calculate real estate property values (requires decryption and currency
        // conversion)
        BigDecimal realEstateAssets =
                realEstateRepository.findByUserIdAndIsActive(userId, true).stream()
                        .filter(property -> property.getSoldDate() == null)
                        .filter(
                                property ->
                                        property.getAcquisitionType()
                                                != org.openfinance.entity.AcquisitionType.PLANNED)
                        .map(
                                property -> {
                                    try {
                                        String currentValueStr = property.getCurrentValue();
                                        if (currentValueStr != null && !currentValueStr.isBlank()) {
                                            BigDecimal currentValue =
                                                    new BigDecimal(currentValueStr);
                                            return convertToBaseCurrency(
                                                    currentValue,
                                                    property.getCurrency(),
                                                    baseCurrency);
                                        }
                                        return BigDecimal.ZERO;
                                    } catch (ExchangeRateUnavailableException e) {
                                        throw e;
                                    } catch (Exception e) {
                                        log.error(
                                                "Failed to decrypt real estate property value for property ID {} (user {}): {}. Skipping property in net worth calculation.",
                                                property.getId(),
                                                userId,
                                                e.getMessage());
                                        return BigDecimal
                                                .ZERO; // Skip corrupted property rather than
                                        // failing entire calculation
                                    }
                                })
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        log.debug(
                "Total assets for user {}: accountAssets={} {}, investmentAssets={} {}, realEstateAssets={} {}, total={} {}",
                userId,
                accountAssets,
                baseCurrency,
                investmentAssets,
                baseCurrency,
                realEstateAssets,
                baseCurrency,
                accountAssets.add(investmentAssets).add(realEstateAssets),
                baseCurrency);

        return accountAssets.add(investmentAssets).add(realEstateAssets);
    }

    /**
     * Calculates total liabilities for a user (backward compatibility - defaults to USD).
     *
     * <p>Includes:
     *
     * <ol>
     *   <li>Negative account balances (e.g., credit card debt)
     *   <li>Liability entity balances
     * </ol>
     *
     * @param userId the user ID
     * @return total liabilities (positive number) in USD
     */
    public BigDecimal calculateTotalLiabilities(Long userId) {
        return calculateTotalLiabilities(userId, defaultCurrencyProvider.resolveForUser(userId));
    }

    /**
     * Calculates total liabilities for a user in a specified base currency.
     *
     * <p>Includes:
     *
     * <ol>
     *   <li>Negative account balances (e.g., credit card debt)
     *   <li>Liability entity balances (encrypted - requires encryption key)
     * </ol>
     *
     * <p>Requirement REQ-6.1.7: Include liabilities in net worth calculation
     *
     * <p>Requirement REQ-6.2: Multi-currency support with exchange rate conversion
     *
     * @param userId the user ID
     * @param baseCurrency the base currency for calculation (e.g., "USD", "EUR")
     * @return total liabilities (positive number) in the specified base currency
     */
    public BigDecimal calculateTotalLiabilities(Long userId, String baseCurrency) {
        List<Account> accounts = accountRepository.findByUserId(userId);

        // Sum of negative account balances, converted to positive and to base currency
        BigDecimal negativeBalances =
                accounts.stream()
                        .filter(account -> account.isPresentAt(ReportingClock.today()))
                        .filter(account -> account.getBalance().compareTo(BigDecimal.ZERO) < 0)
                        .map(
                                account ->
                                        convertToBaseCurrency(
                                                account.getBalance().abs(),
                                                account.getCurrency(),
                                                baseCurrency))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        // Calculate liability entity balances (decrypted via JPA converters)
        BigDecimal liabilityDebts =
                liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId).stream()
                        .filter(liability -> liability.getRepresentedByAccountId() == null)
                        .map(
                                liability -> {
                                    String balanceStr = liability.getCurrentBalance();
                                    if (balanceStr != null && !balanceStr.isBlank()) {
                                        BigDecimal balance = new BigDecimal(balanceStr);
                                        return convertToBaseCurrency(
                                                balance, liability.getCurrency(), baseCurrency);
                                    }
                                    return BigDecimal.ZERO;
                                })
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        log.debug(
                "Total liabilities: negativeBalances={} {}, liabilityDebts={} {}, total={} {}",
                negativeBalances,
                baseCurrency,
                liabilityDebts,
                baseCurrency,
                negativeBalances.add(liabilityDebts),
                baseCurrency);

        return negativeBalances.add(liabilityDebts);
    }

    /**
     * Converts an amount from one currency to another using exchange rates.
     *
     * <p>If the currencies are the same, returns the original amount. If conversion fails, logs a
     * warning and returns the original amount as fallback.
     *
     * <p>Requirement REQ-6.2: Multi-currency support with exchange rate conversion
     *
     * @param amount the amount to convert
     * @param fromCurrency the source currency code (e.g., "EUR")
     * @param baseCurrency the target currency code (e.g., "USD")
     * @return the converted amount in base currency
     */
    private BigDecimal convertToBaseCurrency(
            BigDecimal amount, String fromCurrency, String baseCurrency) {
        return convertToBaseCurrency(amount, fromCurrency, baseCurrency, null);
    }

    private BigDecimal convertToBaseCurrency(
            BigDecimal amount, String fromCurrency, String baseCurrency, LocalDate date) {
        if (amount == null || amount.compareTo(BigDecimal.ZERO) == 0) {
            return BigDecimal.ZERO;
        }

        if (fromCurrency != null && fromCurrency.equalsIgnoreCase(baseCurrency)) {
            return amount;
        }

        try {
            return date == null
                    ? exchangeRateService.convert(amount, fromCurrency, baseCurrency)
                    : exchangeRateService.convert(amount, fromCurrency, baseCurrency, date);
        } catch (Exception e) {
            throw new ExchangeRateUnavailableException(fromCurrency, baseCurrency, e);
        }
    }

    /**
     * Saves a net worth snapshot for the current date (backward compatibility - defaults to USD).
     *
     * <p>If a snapshot already exists for today, it will be updated. Otherwise, a new snapshot is
     * created.
     *
     * <p>Requirement REQ-2.5.1: Save current net worth snapshot
     *
     * @param userId the user ID
     * @return the saved net worth snapshot
     */
    public NetWorth saveNetWorthSnapshot(Long userId) {
        return saveNetWorthSnapshot(
                userId, ReportingClock.today(), defaultCurrencyProvider.resolveForUser(userId));
    }

    /**
     * Saves a net worth snapshot for a specific date (backward compatibility - defaults to USD).
     *
     * <p>If a snapshot already exists for the date, it will be updated. Otherwise, a new snapshot
     * is created.
     *
     * @param userId the user ID
     * @param date the snapshot date
     * @return the saved net worth snapshot
     */
    public NetWorth saveNetWorthSnapshot(Long userId, LocalDate date) {
        return saveNetWorthSnapshot(userId, date, defaultCurrencyProvider.resolveForUser(userId));
    }

    /**
     * Saves a net worth snapshot for a specific date in a specified base currency.
     *
     * <p>If a snapshot already exists for the date, it will be updated. Otherwise, a new snapshot
     * is created.
     *
     * <p>Requirement REQ-2.5.1: Save current net worth snapshot
     *
     * <p>Requirement REQ-6.2: Multi-currency support with exchange rate conversion
     *
     * @param userId the user ID
     * @param date the snapshot date
     * @param baseCurrency the base currency for the snapshot (e.g., "USD", "EUR")
     * @return the saved net worth snapshot
     */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    @CacheEvict(
            value = {"dashboardSummary", "netWorthSummary"},
            key = "#userId")
    public NetWorth saveNetWorthSnapshot(Long userId, LocalDate date, String baseCurrency) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (date == null) {
            throw new IllegalArgumentException("Date cannot be null");
        }
        if (baseCurrency == null || baseCurrency.isBlank()) {
            throw new IllegalArgumentException("Base currency cannot be null or blank");
        }

        log.debug(
                "Saving net worth snapshot for user {} on date {} in {}",
                userId,
                date,
                baseCurrency);

        // Read-heavy calculation runs outside any transaction (NOT_SUPPORTED) so the connection
        // that performs the write below never holds a WAL read-snapshot from these SELECTs, which
        // is what SQLite reports as SQLITE_BUSY_SNAPSHOT under concurrent writers.
        BigDecimal totalAssets = calculateTotalAssets(userId, baseCurrency);
        BigDecimal totalLiabilities = calculateTotalLiabilities(userId, baseCurrency);
        BigDecimal netWorth = totalAssets.subtract(totalLiabilities);
        Long currencyId = resolveCurrencyId(baseCurrency);

        // Serialize the check-then-write per user so concurrent callers cannot both INSERT for the
        // same (user_id, snapshot_date) and trip the unique index. The critical section spans the
        // writer's own transaction (committed at the proxy boundary), so the winning INSERT is
        // visible before the next caller reads.
        Object userLock = snapshotLocks.computeIfAbsent(userId, k -> new Object());
        synchronized (userLock) {
            return snapshotWriter.upsert(
                    userId,
                    date,
                    baseCurrency,
                    totalAssets,
                    totalLiabilities,
                    netWorth,
                    currencyId);
        }
    }

    /**
     * Retrieves net worth history for a user within a date range.
     *
     * <p>Returns snapshots ordered by date ascending (oldest first) for time-series analysis.
     *
     * <p>Requirement REQ-2.5.2: Get historical net worth data
     *
     * @param userId the user ID
     * @param startDate the start date (inclusive)
     * @param endDate the end date (inclusive)
     * @return list of net worth snapshots
     */
    @Transactional(readOnly = true)
    public List<NetWorth> getNetWorthHistory(Long userId, LocalDate startDate, LocalDate endDate) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (startDate == null) {
            throw new IllegalArgumentException("Start date cannot be null");
        }
        if (endDate == null) {
            throw new IllegalArgumentException("End date cannot be null");
        }
        if (startDate.isAfter(endDate)) {
            throw new IllegalArgumentException("Start date must be before or equal to end date");
        }

        log.debug(
                "Retrieving net worth history for user {} from {} to {}",
                userId,
                startDate,
                endDate);
        return netWorthRepository.findByUserIdAndDateRange(userId, startDate, endDate);
    }

    /**
     * Retrieves the most recent net worth snapshot for a user.
     *
     * @param userId the user ID
     * @return optional containing the latest snapshot, or empty if none exist
     */
    @Transactional(readOnly = true)
    public Optional<NetWorth> getLatestNetWorth(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        log.debug("Retrieving latest net worth for user {}", userId);
        return netWorthRepository.findLatestByUserId(userId);
    }

    /**
     * Retrieves the net worth snapshot from approximately one month ago. Used to calculate monthly
     * change in net worth for the dashboard.
     *
     * @param userId the user ID
     * @return optional containing the snapshot from ~1 month ago, or empty if not found
     */
    @Transactional(readOnly = true)
    public Optional<NetWorth> getNetWorthOneMonthAgo(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        LocalDate oneMonthAgo = ReportingClock.today().minusMonths(1);
        log.debug("Retrieving net worth for user {} from approximately {}", userId, oneMonthAgo);
        return netWorthRepository.findClosestToDate(userId, oneMonthAgo);
    }

    /**
     * Calculates the change in net worth from the previous month.
     *
     * @param userId the user ID
     * @return a NetWorthChange object with amount and percentage, or zero values if no previous
     *     data
     */
    @Transactional(readOnly = true)
    public NetWorthChange calculateMonthlyChange(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        Optional<NetWorth> current = getLatestNetWorth(userId);
        Optional<NetWorth> previous = getNetWorthOneMonthAgo(userId);

        if (current.isEmpty()) {
            log.debug("No current net worth data for user {}", userId);
            return new NetWorthChange(BigDecimal.ZERO, BigDecimal.ZERO, false);
        }

        if (previous.isEmpty()) {
            log.debug(
                    "No previous month net worth data for user {}, returning no-comparison indicator",
                    userId);
            // Return the full net worth as the amount, but flag that there is no prior
            // period to compare against
            return new NetWorthChange(current.get().getNetWorth(), null, false);
        }

        NetWorth comparable = inReportingCurrency(previous.get(), current.get().getCurrency());
        BigDecimal change = current.get().calculateChangeFrom(comparable);
        BigDecimal percentageChange = current.get().calculatePercentageChangeFrom(comparable);

        log.debug(
                "Monthly change calculated for user {}: amount={}, percentage={}%",
                userId, change, percentageChange);

        return new NetWorthChange(change, percentageChange, true);
    }

    /**
     * Deletes old net worth snapshots beyond the retention period. Useful for data retention
     * policies (e.g., keep only last 2 years).
     *
     * @param userId the user ID
     * @param retentionDays number of days to retain (older snapshots will be deleted)
     * @return number of deleted snapshots
     */
    public int cleanupOldSnapshots(Long userId, int retentionDays) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (retentionDays < 0) {
            throw new IllegalArgumentException("Retention days must be non-negative");
        }

        LocalDate cutoffDate = ReportingClock.today().minusDays(retentionDays);
        log.info("Cleaning up net worth snapshots for user {} older than {}", userId, cutoffDate);

        int deletedCount =
                netWorthRepository.deleteByUserIdAndSnapshotDateBefore(userId, cutoffDate);
        log.info("Deleted {} old net worth snapshots for user {}", deletedCount, userId);

        return deletedCount;
    }

    /** Value object representing change in net worth. */
    public record NetWorthChange(BigDecimal amount, BigDecimal percentage, boolean hasComparison) {}

    /**
     * Calculates the change in net worth from the beginning of the given period.
     *
     * @param userId the user ID
     * @param periodDays the number of days to look back
     * @return a NetWorthChange object
     */
    @Transactional(readOnly = true)
    public NetWorthChange calculateChangeForPeriod(Long userId, int periodDays) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        Optional<NetWorth> current = getLatestNetWorth(userId);
        if (current.isEmpty()) {
            return new NetWorthChange(BigDecimal.ZERO, BigDecimal.ZERO, false);
        }
        LocalDate targetDate = ReportingClock.today().minusDays(periodDays);
        Optional<NetWorth> previous = netWorthRepository.findClosestToDate(userId, targetDate);
        if (previous.isEmpty()) {
            return new NetWorthChange(current.get().getNetWorth(), null, false);
        }
        NetWorth comparable = inReportingCurrency(previous.get(), current.get().getCurrency());
        BigDecimal change = current.get().calculateChangeFrom(comparable);
        BigDecimal percentageChange = current.get().calculatePercentageChangeFrom(comparable);
        return new NetWorthChange(change, percentageChange, true);
    }

    /** Returns a presentation snapshot using dated FX without rewriting stored source values. */
    @Transactional(readOnly = true)
    public NetWorth inReportingCurrency(NetWorth snapshot, String currency) {
        if (currency.equals(snapshot.getCurrency())) return snapshot;
        return NetWorth.builder()
                .userId(snapshot.getUserId())
                .snapshotDate(snapshot.getSnapshotDate())
                .reconstructed(snapshot.isReconstructed())
                .currency(currency)
                .totalAssets(
                        convertToBaseCurrency(
                                snapshot.getTotalAssets(),
                                snapshot.getCurrency(),
                                currency,
                                snapshot.getSnapshotDate()))
                .totalLiabilities(
                        convertToBaseCurrency(
                                snapshot.getTotalLiabilities(),
                                snapshot.getCurrency(),
                                currency,
                                snapshot.getSnapshotDate()))
                .netWorth(
                        convertToBaseCurrency(
                                snapshot.getNetWorth(),
                                snapshot.getCurrency(),
                                currency,
                                snapshot.getSnapshotDate()))
                .build();
    }

    /**
     * Backfills missing monthly net worth snapshots between startDate and endDate by computing
     * historical account balances from transaction data.
     *
     * @param userId the user ID
     * @param startDate the start of the range to backfill
     * @param endDate the end of the range (capped at today)
     * @param baseCurrency the user's base currency
     * @return the number of new snapshots created
     */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public int backfillNetWorthHistory(
            Long userId, LocalDate startDate, LocalDate endDate, String baseCurrency) {
        return backfillNetWorthHistory(userId, startDate, endDate, baseCurrency, false);
    }

    /**
     * Backfills monthly net worth snapshots between startDate and endDate.
     *
     * <p>When {@code force=true} all existing snapshots in the range are deleted first so every
     * snapshot is freshly computed â€” useful after the user edits historical transaction amounts
     * or property values.
     *
     * <p>When an encryption key is provided, real estate properties (using their value at each
     * target date from {@code real_estate_value_history}) and liabilities (balance reconstructed by
     * reversing repayment transactions that occurred after each target date) are included alongside
     * accounts and assets.
     *
     * @param userId the user ID
     * @param startDate the start of the range to backfill
     * @param endDate the end of the range (capped at today)
     * @param baseCurrency the userâ€™s base currency
     * @param encryptionKey optional; required to include real estate and liabilities
     * @param force when true, delete and recompute existing snapshots
     * @return the number of snapshots created
     */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public int backfillNetWorthHistory(
            Long userId,
            LocalDate startDate,
            LocalDate endDate,
            String baseCurrency,
            boolean force) {
        LocalDate effectiveEnd =
                endDate.isAfter(ReportingClock.today()) ? ReportingClock.today() : endDate;
        if (startDate.isAfter(effectiveEnd)) return 0;

        if (force) {
            int deleted = snapshotWriter.deleteRange(userId, startDate, effectiveEnd);
            log.info(
                    "Force-recalculate: deleted {} existing net worth snapshots for user {} in range {} to {}",
                    deleted,
                    userId,
                    startDate,
                    effectiveEnd);
        }

        List<Account> accounts = accountRepository.findByUserId(userId);
        List<Asset> assets = assetRepository.findByUserId(userId);

        // New quotes invalidate derived snapshots. Finish those writes before deciding which
        // dates to rebuild, including dates when a holding's quantity was still zero.
        for (Asset asset : assets) {
            if (!asset.isPhysical()
                    && asset.getType() != org.openfinance.entity.AssetType.REAL_ESTATE
                    && asset.getAcquisitionType() != org.openfinance.entity.AcquisitionType.PLANNED
                    && (asset.getSoldDate() == null || asset.getSoldDate().isAfter(startDate))) {
                historicalAssetValuation.preparePrices(asset, startDate, effectiveEnd);
            }
        }

        int savedCount =
                reconstructPositions(
                        userId,
                        baseCurrency,
                        accounts,
                        assets,
                        observationDates(startDate, effectiveEnd),
                        false,
                        snapshot -> {
                            synchronized (
                                    snapshotLocks.computeIfAbsent(
                                            userId, ignored -> new Object())) {
                                snapshotWriter.saveReconstructed(userId, snapshot);
                            }
                        });
        log.info(
                "Backfilled {} net worth snapshots for user {} from {} to {}",
                savedCount,
                userId,
                startDate,
                effectiveEnd);
        return savedCount;
    }

    /**
     * Existing observations plus missing month starts and exact boundaries reconstructed in memory.
     */
    @Transactional(readOnly = true)
    public List<NetWorth> readNetWorthSeries(
            Long userId, LocalDate start, LocalDate end, String currency) {
        if (end.isAfter(ReportingClock.today())) end = ReportingClock.today();
        if (start.isAfter(end)) return List.of();
        Map<LocalDate, NetWorth> points = new java.util.TreeMap<>();
        for (NetWorth saved : getNetWorthHistory(userId, start, end))
            points.put(saved.getSnapshotDate(), inReportingCurrency(saved, currency));
        if (end.equals(ReportingClock.today())) {
            BigDecimal totalAssets = calculateTotalAssets(userId, currency);
            BigDecimal totalLiabilities = calculateTotalLiabilities(userId, currency);
            points.put(
                    end,
                    NetWorth.builder()
                            .snapshotDate(end)
                            .totalAssets(totalAssets)
                            .totalLiabilities(totalLiabilities)
                            .netWorth(totalAssets.subtract(totalLiabilities))
                            .currency(currency)
                            .build());
        }
        java.util.SortedSet<LocalDate> missing = observationDates(start, end);
        missing.removeAll(points.keySet());
        if (!missing.isEmpty())
            reconstructPositions(
                    userId,
                    currency,
                    accountRepository.findByUserId(userId),
                    assetRepository.findByUserId(userId),
                    missing,
                    true,
                    snapshot -> points.put(snapshot.getSnapshotDate(), snapshot));
        return List.copyOf(points.values());
    }

    /** A dated correction may invalidate only the interior of a previously complete range. */
    public static boolean needsHistoryBackfill(
            List<NetWorth> history, LocalDate start, LocalDate end) {
        if (history.size() < 3) return true;
        Set<LocalDate> required = observationDates(start, end);
        for (NetWorth snapshot : history) required.remove(snapshot.getSnapshotDate());
        return !required.isEmpty();
    }

    private static java.util.SortedSet<LocalDate> observationDates(
            LocalDate startDate, LocalDate effectiveEnd) {
        java.util.SortedSet<LocalDate> dates =
                new java.util.TreeSet<>(List.of(startDate, effectiveEnd));
        for (LocalDate month = startDate.withDayOfMonth(1);
                !month.isAfter(effectiveEnd);
                month = month.plusMonths(1)) if (!month.isBefore(startDate)) dates.add(month);
        return dates;
    }

    private int reconstructPositions(
            Long userId,
            String baseCurrency,
            List<Account> accounts,
            List<Asset> assets,
            Set<LocalDate> snapshotDates,
            boolean recordedQuotesOnly,
            java.util.function.Consumer<NetWorth> collect) {
        if (snapshotDates.isEmpty()) return 0;
        List<Transaction> allTransactions = transactionRepository.findByUserId(userId);
        // Group transactions by source account and destination account
        Map<Long, List<Transaction>> txBySourceAccount =
                allTransactions.stream().collect(Collectors.groupingBy(Transaction::getAccountId));
        Map<Long, List<Transaction>> txByDestAccount =
                allTransactions.stream()
                        .filter(t -> t.getToAccountId() != null)
                        .collect(Collectors.groupingBy(Transaction::getToAccountId));

        // Build per-account earliest activity date (min of opening_date and earliest
        // transaction)
        Map<Long, LocalDate> accountEarliestDate = new java.util.HashMap<>();
        for (Account account : accounts) {
            LocalDate earliest = account.getOpeningDate();
            List<Transaction> acctTx =
                    txBySourceAccount.getOrDefault(account.getId(), new ArrayList<>());
            for (Transaction t : acctTx) {
                if (t.getDate() != null && (earliest == null || t.getDate().isBefore(earliest))) {
                    earliest = t.getDate();
                }
            }
            List<Transaction> acctDestTx =
                    txByDestAccount.getOrDefault(account.getId(), new ArrayList<>());
            for (Transaction t : acctDestTx) {
                if (t.getDate() != null && (earliest == null || t.getDate().isBefore(earliest))) {
                    earliest = t.getDate();
                }
            }
            accountEarliestDate.put(account.getId(), earliest);
        }

        // Pre-load data needed for encrypted entities (only when key is available)
        List<RealEstateProperty> realEstateProps = realEstateRepository.findByUserId(userId);
        Map<Long, List<org.openfinance.entity.PropertyStatusHistory>> statusByProperty =
                propertyStatusHistoryRepository.findByUserId(userId).stream()
                        .collect(
                                Collectors.groupingBy(
                                        org.openfinance.entity.PropertyStatusHistory
                                                ::getPropertyId));
        List<Liability> liabilities = liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId);

        // Pre-load real estate value history, grouped by property ID
        Map<Long, List<RealEstateValueHistory>> valueHistoryByProperty =
                realEstateValueHistoryRepository.findByUserId(userId).stream()
                        .collect(Collectors.groupingBy(RealEstateValueHistory::getPropertyId));
        for (RealEstateProperty property : realEstateProps) {
            if (valueHistoryByProperty.containsKey(property.getId())) continue;
            RealEstateValueHistory legacy =
                    PropertyValuationHistory.unrecorded(property, List.of());
            if (legacy != null) valueHistoryByProperty.put(property.getId(), List.of(legacy));
        }

        // Pre-group liability-linked movement transactions by liability ID. REPAYMENT movements
        // reverse their stored principal; DISBURSEMENT movements increase debt by their full
        // amount.
        Map<Long, List<Transaction>> movementsByLiability =
                allTransactions.stream()
                        .filter(t -> t.getLiabilityId() != null)
                        .collect(Collectors.groupingBy(Transaction::getLiabilityId));

        Map<Long, PhysicalAssetTimeline> timelines =
                physicalTimelines(userId, assets, allTransactions);
        int savedCount = 0;
        for (LocalDate targetDate : snapshotDates) {

            if (recordedQuotesOnly
                    || netWorthRepository
                            .findByUserIdAndSnapshotDate(userId, targetDate)
                            .isEmpty()) {
                BigDecimal totalAssets = BigDecimal.ZERO;
                BigDecimal totalLiabilities = BigDecimal.ZERO;
                Set<Long> excludedAccounts =
                        AccountValuation.excludedAccountIds(accounts, targetDate);

                for (Account account : accounts) {
                    if (excludedAccounts.contains(account.getId())) continue;
                    LocalDate earliest = accountEarliestDate.get(account.getId());
                    if (earliest != null && earliest.isAfter(targetDate)) {
                        continue;
                    }
                    BigDecimal historicalBalance =
                            computeHistoricalBalance(
                                    account, targetDate, txBySourceAccount, txByDestAccount);
                    AccountCurrencyService.Position position =
                            accountCurrencyService.historicalPosition(
                                    account, historicalBalance, targetDate, userId);
                    BigDecimal convertedBalance =
                            convertToBaseCurrency(
                                    position.amount(),
                                    position.currency(),
                                    baseCurrency,
                                    targetDate);

                    if (convertedBalance.compareTo(BigDecimal.ZERO) > 0) {
                        totalAssets = totalAssets.add(convertedBalance);
                    } else if (convertedBalance.compareTo(BigDecimal.ZERO) < 0) {
                        totalLiabilities = totalLiabilities.add(convertedBalance.abs());
                    }
                }

                // Value financial holdings using dated market prices and historical quantities,
                // gated by purchaseDate. Skip REAL_ESTATE type to avoid double-counting
                // with RealEstateProperty entities below.
                for (Asset asset : assets) {
                    if (excludedAccounts.contains(asset.getAccountId())) continue;
                    if (asset.getSoldDate() != null && !asset.getSoldDate().isAfter(targetDate))
                        continue;
                    if (asset.getAcquisitionType()
                            == org.openfinance.entity.AcquisitionType.PLANNED) continue;
                    if (asset.getType() == org.openfinance.entity.AssetType.REAL_ESTATE) {
                        continue;
                    }
                    if (asset.getPurchaseDate() != null
                            && asset.getPurchaseDate().isAfter(targetDate)) {
                        continue;
                    }
                    if (asset.getPurchasePrice() == null || asset.getQuantity() == null) {
                        continue;
                    }
                    if (asset.isPhysical()) {
                        totalAssets =
                                totalAssets.add(
                                        convertToBaseCurrency(
                                                timelines.get(asset.getId()).valueAt(targetDate),
                                                asset.getCurrency(),
                                                baseCurrency,
                                                targetDate));
                        continue;
                    }
                    BigDecimal marketValue =
                            recordedQuotesOnly
                                    ? historicalAssetValuation.recordedValueAt(
                                            asset, allTransactions, targetDate, baseCurrency)
                                    : historicalAssetValuation.valueAt(
                                            asset, allTransactions, targetDate, baseCurrency);
                    totalAssets = totalAssets.add(marketValue);
                }

                // Include real estate and liabilities.
                {
                    // Real estate: use the value that was in effect at targetDate
                    // (latest history entry whose effectiveDate <= targetDate),
                    // falling back to purchasePrice if no history entry exists yet.
                    for (RealEstateProperty property : realEstateProps) {
                        if (property.getSoldDate() != null
                                && !property.getSoldDate().isAfter(targetDate)) continue;
                        if (!propertyWasActive(
                                statusByProperty.getOrDefault(property.getId(), List.of()),
                                targetDate)) continue;
                        if (property.getAcquisitionType()
                                == org.openfinance.entity.AcquisitionType.PLANNED) continue;
                        if (property.getPurchaseDate() != null
                                && property.getPurchaseDate().isAfter(targetDate)) {
                            continue; // not yet owned at this point in history
                        }
                        try {
                            List<RealEstateValueHistory> history =
                                    valueHistoryByProperty.getOrDefault(
                                            property.getId(), List.of());
                            // Find the most recent entry on or before targetDate
                            PropertyValuationHistory.Valuation valuation =
                                    PropertyValuationHistory.atDate(
                                            property,
                                            history.stream()
                                                    .filter(h -> valuationAppliesAt(h, targetDate))
                                                    .toList(),
                                            targetDate);
                            BigDecimal converted =
                                    convertToBaseCurrency(
                                            valuation.amount(),
                                            valuation.currency(),
                                            baseCurrency,
                                            targetDate);
                            if (converted.compareTo(BigDecimal.ZERO) > 0) {
                                totalAssets = totalAssets.add(converted);
                            }
                        } catch (ExchangeRateUnavailableException e) {
                            throw e;
                        } catch (Exception e) {
                            log.warn(
                                    "Could not compute historical value for real estate property {} in backfill, skipping",
                                    property.getId());
                        }
                    }

                    // Liabilities: reconstruct outstanding balance at targetDate by reversing
                    // liability-linked movements that occurred AFTER targetDate — repayments
                    // reduced the balance after our target point in time (add the principal leg
                    // back), while disbursements raised it (subtract the full drawdown, which was
                    // not yet in the balance at targetDate).
                    for (Liability liability : liabilities) {
                        if (liability.getRepresentedByAccountId() != null) continue;
                        if (liability.getStartDate() != null
                                && liability.getStartDate().isAfter(targetDate)) {
                            continue; // liability didn't exist yet
                        }
                        try {
                            BigDecimal historicalBalance =
                                    computeHistoricalLiabilityBalance(
                                            liability, targetDate, movementsByLiability);
                            BigDecimal converted =
                                    convertToBaseCurrency(
                                            historicalBalance,
                                            liability.getCurrency(),
                                            baseCurrency,
                                            targetDate);
                            if (converted.compareTo(BigDecimal.ZERO) > 0) {
                                totalLiabilities = totalLiabilities.add(converted);
                            }
                        } catch (ExchangeRateUnavailableException e) {
                            throw e;
                        } catch (Exception e) {
                            log.warn(
                                    "Could not compute historical balance for liability {} in backfill, skipping",
                                    liability.getId());
                        }
                    }
                }

                boolean existed =
                        accountEarliestDate.values().stream()
                                        .anyMatch(d -> d == null || !d.isAfter(targetDate))
                                || assets.stream()
                                        .anyMatch(
                                                a ->
                                                        a.getAcquisitionType()
                                                                        != org.openfinance.entity
                                                                                .AcquisitionType
                                                                                .PLANNED
                                                                && !a.getPurchaseDate()
                                                                        .isAfter(targetDate))
                                || realEstateProps.stream()
                                        .anyMatch(
                                                p ->
                                                        p.getAcquisitionType()
                                                                        != org.openfinance.entity
                                                                                .AcquisitionType
                                                                                .PLANNED
                                                                && !p.getPurchaseDate()
                                                                        .isAfter(targetDate))
                                || liabilities.stream()
                                        .anyMatch(l -> !l.getStartDate().isAfter(targetDate));
                if (targetDate.equals(ReportingClock.today())) {
                    // Today's point is an observed position, including booked cash and current
                    // quotes.
                    totalAssets = calculateTotalAssets(userId, baseCurrency);
                    totalLiabilities = calculateTotalLiabilities(userId, baseCurrency);
                }
                if (existed) {
                    BigDecimal netWorthAtDate = totalAssets.subtract(totalLiabilities);
                    NetWorth snapshot =
                            NetWorth.builder()
                                    .userId(userId)
                                    .snapshotDate(targetDate)
                                    .reconstructed(true)
                                    .totalAssets(totalAssets)
                                    .totalLiabilities(totalLiabilities)
                                    .netWorth(netWorthAtDate)
                                    .currency(baseCurrency)
                                    .currencyId(resolveCurrencyId(baseCurrency))
                                    .build();
                    collect.accept(snapshot);
                    savedCount++;
                    log.debug(
                            "Backfilled net worth snapshot for user {} on {}: assets={}, liabilities={}, net={}",
                            userId,
                            targetDate,
                            totalAssets,
                            totalLiabilities,
                            netWorthAtDate);
                }
            }
        }
        return savedCount;
    }

    /** Reporting-currency own-cash balances at the requested observation date. */
    @Transactional(readOnly = true)
    public Map<Long, BigDecimal> getAccountBalancesAt(
            Long userId, LocalDate date, String baseCurrency) {
        Map<Long, List<Transaction>> movements =
                transactionRepository.findByUserId(userId).stream()
                        .filter(t -> !Boolean.TRUE.equals(t.getIsDeleted()))
                        .collect(Collectors.groupingBy(Transaction::getAccountId));
        Map<Long, BigDecimal> result = new java.util.HashMap<>();
        for (Account account : accountRepository.findByUserId(userId)) {
            LocalDate opening = account.getOpeningDate();
            for (Transaction movement : movements.getOrDefault(account.getId(), List.of())) {
                if (opening == null || movement.getDate().isBefore(opening))
                    opening = movement.getDate();
            }
            if ((opening != null && opening.isAfter(date)) || !account.isPresentAt(date)) continue;
            BigDecimal balance =
                    date.equals(ReportingClock.today())
                            ? account.getBalance()
                            : computeHistoricalBalance(account, date, movements, Map.of());
            AccountCurrencyService.Position position =
                    accountCurrencyService.historicalPosition(account, balance, date, userId);
            result.put(
                    account.getId(),
                    convertToBaseCurrency(
                            position.amount(), position.currency(), baseCurrency, date));
        }
        return result;
    }

    /** Shared dated principal reconstruction for history and repayment estimates. */
    @Transactional(readOnly = true)
    public BigDecimal getLiabilityBalanceAt(Liability liability, LocalDate date) {
        if (beforeLiabilityConversion(liability, date))
            return getAccountBalancesAt(liability.getUserId(), date, liability.getCurrency())
                    .getOrDefault(liability.getConvertedFromAccountId(), BigDecimal.ZERO)
                    .negate()
                    .max(BigDecimal.ZERO);
        if (liability.getStartDate() != null && date.isBefore(liability.getStartDate()))
            return BigDecimal.ZERO;
        if (liability.getRepresentedByAccountId() != null) {
            return getAccountBalancesAt(liability.getUserId(), date, liability.getCurrency())
                    .getOrDefault(liability.getRepresentedByAccountId(), BigDecimal.ZERO)
                    .negate()
                    .max(BigDecimal.ZERO);
        }
        List<Transaction> movements =
                transactionRepository.findByLiabilityIdAndUserId(
                        liability.getId(), liability.getUserId());
        return computeHistoricalLiabilityBalance(
                liability, date, Map.of(liability.getId(), movements));
    }

    /** Daily closing principal for standalone debt, loading its movements and tranches once. */
    @Transactional(readOnly = true)
    public List<org.openfinance.dto.BalanceHistoryPoint> getStandaloneLiabilityBalanceHistory(
            Liability liability, LocalDate startDate, LocalDate endDate) {
        if (liability.getRepresentedByAccountId() != null) {
            throw new IllegalArgumentException("Account-backed debt uses account balance history");
        }
        LocalDate firstDate =
                liability.getStartDate() != null && liability.getStartDate().isAfter(startDate)
                        ? liability.getStartDate()
                        : startDate;
        if (firstDate.isAfter(endDate)) return List.of();
        List<LocalDate> dates = firstDate.datesUntil(endDate.plusDays(1)).toList();
        Map<LocalDate, BigDecimal> balances = getStandaloneLiabilityBalancesAt(liability, dates);
        return dates.stream()
                .map(date -> new org.openfinance.dto.BalanceHistoryPoint(date, balances.get(date)))
                .toList();
    }

    /**
     * Closing principal on selected dates, sharing the same reconstruction as net-worth history.
     */
    @Transactional(readOnly = true)
    public Map<LocalDate, BigDecimal> getStandaloneLiabilityBalancesAt(
            Liability liability, List<LocalDate> dates) {
        if (liability.getRepresentedByAccountId() != null) {
            throw new IllegalArgumentException("Account-backed debt uses account balance history");
        }
        if (dates.isEmpty()) return Map.of();
        List<Transaction> movements =
                transactionRepository.findByLiabilityIdAndUserId(
                        liability.getId(), liability.getUserId());
        List<org.openfinance.entity.LiabilityTranche> tranches =
                liabilityTrancheRepository.findByLiabilityIdAndUserId(
                        liability.getId(), liability.getUserId());
        Map<LocalDate, BigDecimal> history = new java.util.LinkedHashMap<>();
        Map<Long, List<Transaction>> movementsByLiability = Map.of(liability.getId(), movements);
        Account source =
                liability.getConvertedFromAccountId() == null
                        ? null
                        : accountRepository
                                .findByIdAndUserId(
                                        liability.getConvertedFromAccountId(),
                                        liability.getUserId())
                                .orElse(null);
        Map<Long, List<Transaction>> sourceMovements =
                source == null
                        ? Map.of()
                        : Map.of(
                                source.getId(),
                                transactionRepository
                                        .findAllForAccount(source.getId(), liability.getUserId())
                                        .stream()
                                        .filter(tx -> !Boolean.TRUE.equals(tx.getIsDeleted()))
                                        .toList());
        for (LocalDate date : dates) {
            history.put(
                    date,
                    source != null && beforeLiabilityConversion(liability, date)
                            ? convertedSourceDebt(source, date, sourceMovements, liability)
                            : liability.getStartDate() != null
                                            && date.isBefore(liability.getStartDate())
                                    ? BigDecimal.ZERO
                                    : computeHistoricalLiabilityBalance(
                                            liability, date, movementsByLiability, tranches));
        }
        return history;
    }

    private boolean beforeLiabilityConversion(Liability liability, LocalDate date) {
        return liability.getConvertedFromAccountId() != null
                && liability.getBalanceStartDate() != null
                && date.isBefore(liability.getBalanceStartDate());
    }

    private BigDecimal convertedSourceDebt(
            Account source,
            LocalDate date,
            Map<Long, List<Transaction>> movements,
            Liability liability) {
        if (date.isBefore(source.getOpeningDate())) return BigDecimal.ZERO;
        BigDecimal balance = computeHistoricalBalance(source, date, movements, Map.of());
        AccountCurrencyService.Position position =
                accountCurrencyService.historicalPosition(
                        source, balance, date, liability.getUserId());
        return convertToBaseCurrency(
                        position.amount(), position.currency(), liability.getCurrency(), date)
                .negate()
                .max(BigDecimal.ZERO);
    }

    private boolean propertyWasActive(
            List<org.openfinance.entity.PropertyStatusHistory> history, LocalDate date) {
        return history.stream()
                .filter(h -> !h.getEffectiveDate().isAfter(date))
                .max(
                        Comparator.comparing(
                                        org.openfinance.entity.PropertyStatusHistory
                                                ::getEffectiveDate)
                                .thenComparing(org.openfinance.entity.PropertyStatusHistory::getId))
                .map(org.openfinance.entity.PropertyStatusHistory::isActive)
                .orElse(true);
    }

    private boolean valuationAppliesAt(RealEstateValueHistory history, LocalDate date) {
        if (history.getSourceTrancheId() == null) return true;
        return liabilityTrancheRepository
                .findByIdAndUserId(history.getSourceTrancheId(), history.getUserId())
                .map(t -> t.getReversedDate() == null || t.getReversedDate().isAfter(date))
                .orElse(true);
    }

    /** Reverses dated draws and exact booked principal to reconstruct outstanding debt. */
    private BigDecimal computeHistoricalLiabilityBalance(
            Liability liability,
            LocalDate targetDate,
            Map<Long, List<Transaction>> movementsByLiability) {
        return computeHistoricalLiabilityBalance(
                liability,
                targetDate,
                movementsByLiability,
                liabilityTrancheRepository.findByLiabilityIdAndUserId(
                        liability.getId(), liability.getUserId()));
    }

    private BigDecimal computeHistoricalLiabilityBalance(
            Liability liability,
            LocalDate targetDate,
            Map<Long, List<Transaction>> movementsByLiability,
            List<org.openfinance.entity.LiabilityTranche> tranches) {
        if (liability.getBalanceStartDate() != null
                && targetDate.isBefore(liability.getBalanceStartDate())) return BigDecimal.ZERO;
        String balanceStr = liability.getCurrentBalance();
        if (balanceStr == null || balanceStr.isBlank()) {
            return BigDecimal.ZERO;
        }
        BigDecimal currentBalance = new BigDecimal(balanceStr);

        // Movements after targetDate changed the balance — reverse them to restore the earlier
        // balance. Repayments reduced it (add the principal leg back); disbursements raised it
        // (subtract the full drawdown that was not yet outstanding).
        List<Transaction> movementsAfter =
                movementsByLiability.getOrDefault(liability.getId(), List.of()).stream()
                        .filter(t -> t.getDate() != null && t.getDate().isAfter(targetDate))
                        .collect(Collectors.toList());

        BigDecimal reversed = BigDecimal.ZERO;
        for (Transaction t : movementsAfter) {
            if (t.getMovementType() == MovementType.DISBURSEMENT) {
                reversed =
                        reversed.subtract(
                                t.getOriginalCurrency() != null
                                        ? t.getOriginalAmount()
                                        : t.getAmount());
            } else {
                reversed = reversed.add(t.getPrincipalAmount());
            }
        }

        for (org.openfinance.entity.LiabilityTranche tranche : tranches) {
            if (!tranche.isDirectDisbursement() || tranche.getDrawnAmount() == null) continue;
            if (tranche.getDrawnDate().isAfter(targetDate))
                reversed = reversed.subtract(tranche.getDrawnAmount());
            if (tranche.getReversedDate() != null
                    && tranche.getReversedDate().isAfter(targetDate)) {
                reversed = reversed.add(tranche.getDrawnAmount());
            }
        }
        BigDecimal historical = currentBalance.add(reversed);
        return historical.max(BigDecimal.ZERO);
    }

    /** Group once per report, including improvements already present in the user's ledger. */
    private Map<Long, PhysicalAssetTimeline> physicalTimelines(
            Long userId, List<Asset> assets, List<Transaction> transactions) {
        if (assets.stream().noneMatch(Asset::isPhysical)) return Map.of();
        Map<Long, List<PhysicalAssetValuation>> entries =
                physicalValuations.findByUserIdOrderByEffectiveDateAscIdAsc(userId).stream()
                        .collect(Collectors.groupingBy(PhysicalAssetValuation::getAssetId));
        Map<Long, List<Transaction>> costs =
                transactions.stream()
                        .filter(tx -> tx.getAssetId() != null)
                        .collect(Collectors.groupingBy(Transaction::getAssetId));
        Map<Long, PhysicalAssetTimeline> result = new java.util.HashMap<>();
        for (Asset asset : assets) {
            if (!asset.isPhysical()
                    || asset.getAcquisitionType() == org.openfinance.entity.AcquisitionType.PLANNED)
                continue;
            Long id = asset.getId();
            result.put(
                    id,
                    new PhysicalAssetTimeline(
                            asset,
                            entries.getOrDefault(id, List.of()),
                            costs.getOrDefault(id, List.of())));
        }
        return result;
    }

    /**
     * Computes the historical balance of an account at a given date by reversing transactions that
     * occurred after that date.
     */
    private BigDecimal computeHistoricalBalance(
            Account account,
            LocalDate targetDate,
            Map<Long, List<Transaction>> txBySourceAccount,
            Map<Long, List<Transaction>> txByDestAccount) {
        BigDecimal currentBalance =
                account.getLiabilityTransferredBalance() != null
                        ? account.getLiabilityTransferredBalance()
                        : account.getBalance();
        BigDecimal delta = BigDecimal.ZERO;

        // Reverse source-account transactions after targetDate
        List<Transaction> sourceTxAfter =
                txBySourceAccount.getOrDefault(account.getId(), new ArrayList<>()).stream()
                        .filter(t -> t.getDate() != null && t.getDate().isAfter(targetDate))
                        .collect(Collectors.toList());

        for (Transaction t : sourceTxAfter) {
            if (t.getType() == TransactionType.INCOME) {
                // Was added after targetDate â†’ reverse: subtract
                delta = delta.subtract(t.getBalanceAmount());
            } else if (t.getType() == TransactionType.EXPENSE
                    || t.getType() == TransactionType.TRANSFER) {
                // Was deducted after targetDate â†’ reverse: add
                delta = delta.add(t.getBalanceAmount());
            }
        }

        // NOTE: Do NOT reverse destination-account transfer rows here. Transfers are persisted as
        // two rows (one per account, each in its own native currency); each account's own row
        // already captures the transfer's effect on that account — mirroring
        // AccountService.recalculateBalance, which sums only own-account rows. Reversing the other
        // side's row would double-count the transfer and, for cross-currency transfers, subtract a
        // foreign-currency amount (e.g. XOF) from this account's native balance, corrupting the
        // reconstructed historical balance.

        return currentBalance.add(delta);
    }

    private Long resolveCurrencyId(String currencyCode) {
        if (currencyCode == null || currencyCode.isBlank()) return null;
        return currencyRepository
                .findByCode(currencyCode)
                .map(org.openfinance.entity.Currency::getId)
                .orElse(null);
    }
}
