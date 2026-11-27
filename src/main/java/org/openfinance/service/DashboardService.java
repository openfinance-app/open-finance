package org.openfinance.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.YearMonth;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.function.Function;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.AccountInterest;
import org.openfinance.dto.AccountSummary;
import org.openfinance.dto.AssetAllocation;
import org.openfinance.dto.BorrowingCapacity;
import org.openfinance.dto.CashFlowGranularity;
import org.openfinance.dto.CashFlowPeriod;
import org.openfinance.dto.CashflowSankeyDto;
import org.openfinance.dto.DashboardSummary;
import org.openfinance.dto.EstimatedInterestSummary;
import org.openfinance.dto.NetWorthAllocation;
import org.openfinance.dto.NetWorthSummary;
import org.openfinance.dto.PortfolioPerformance;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.YearlyBalanceResponse;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.Category;
import org.openfinance.entity.Liability;
import org.openfinance.entity.LiabilityType;
import org.openfinance.entity.NetWorth;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.entity.User;
import org.openfinance.entity.UserSettings;
import org.openfinance.exception.ExchangeRateUnavailableException;
import org.openfinance.mapper.TransactionMapper;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.repository.UserSettingsRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.util.MoneyPrecision;
import org.openfinance.util.ReportingClock;
import org.springframework.cache.annotation.Cacheable;
import org.springframework.data.domain.Pageable;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Propagation;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service layer for dashboard operations and aggregated financial data.
 *
 * <p>This service provides comprehensive dashboard functionality including:
 *
 * <ul>
 *   <li>Complete dashboard summary (net worth, accounts, recent transactions)
 *   <li>Account summaries with balances
 *   <li>Recent transactions with decryption
 *   <li>Cash flow analysis (income vs expenses)
 *   <li>Spending breakdown by category
 * </ul>
 *
 * <p><b>Requirements:</b>
 *
 * <ul>
 *   <li>REQ-2.8.1.1: Dashboard Metrics - Display gross wealth, liabilities, net worth
 *   <li>REQ-2.8.1.2: Trend Visualization - Provide monthly change data
 * </ul>
 *
 * @see DashboardSummary
 * @see NetWorthSummary
 * @see AccountSummary
 * @since 1.0.0
 */
@Service
@Transactional(readOnly = true)
@RequiredArgsConstructor
@Slf4j
public class DashboardService {

    private final NetWorthService netWorthService;
    private final AccountRepository accountRepository;
    private final AssetRepository assetRepository;
    private final AssetService assetService;
    private final LiabilityRepository liabilityRepository;
    private final LiabilityService liabilityService;
    private final TransactionRepository transactionRepository;
    private final org.openfinance.repository.TransactionSplitRepository transactionSplitRepository;
    private final CategoryRepository categoryRepository;
    private final UserRepository userRepository;
    private final UserSettingsRepository userSettingsRepository;
    private final TransactionMapper transactionMapper;
    private final EncryptionService encryptionService;
    private final InterestCalculatorService interestCalculatorService;
    private final ExchangeRateService exchangeRateService;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final org.openfinance.config.BusinessRulesProperties businessRules;
    private final CountryBorrowingRates countryBorrowingRates;
    private final org.springframework.context.MessageSource messageSource;

    private static final Set<String> SALARY_CATEGORY_NAMES =
            Set.of(
                    "salary",
                    "salaries",
                    "net salary",
                    "net pay",
                    "wages",
                    "salaire",
                    "salaires",
                    "salaire net",
                    "salaires nets");

    /** Days per year — used for period fraction calculations. */
    private static final BigDecimal DAYS_PER_YEAR = new BigDecimal("365");

    /**
     * Retrieves a complete dashboard summary for the specified user.
     *
     * <p>This method aggregates data from multiple sources to provide a comprehensive overview of
     * the user's financial position including:
     *
     * <ul>
     *   <li>Current net worth with monthly change
     *   <li>List of accounts with balances (decrypted)
     *   <li>Recent transactions (up to 10 most recent)
     *   <li>Total account count and transaction count
     * </ul>
     *
     * <p><b>Requirement REQ-2.8.1.1:</b> Dashboard displays gross wealth, liabilities, net worth
     *
     * @param userId the ID of the user requesting the dashboard
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive data
     * @return complete dashboard summary with all aggregated data
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Cacheable(value = "dashboardSummary", key = "#userId")
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public DashboardSummary getDashboardSummary(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Generating dashboard summary for user {}", userId);

        // Get net worth summary
        NetWorthSummary netWorthSummary = getNetWorthSummary(userId);

        // Get account summaries (decrypted)
        List<AccountSummary> accountSummaries = getAccountSummaries(userId);

        // Get recent transactions (last 10, decrypted)
        List<TransactionResponse> recentTransactions = getRecentTransactions(userId, 10);

        // Get statistics
        long totalTransactions = transactionRepository.countByUserId(userId);

        // Fetch user's base currency (REQ-6.3.14)
        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () ->
                                        new IllegalArgumentException(
                                                "User not found with ID: " + userId));
        String baseCurrency = user.getBaseCurrency();

        // Build dashboard summary
        DashboardSummary dashboard =
                DashboardSummary.builder()
                        .netWorth(netWorthSummary)
                        .accounts(accountSummaries)
                        .recentTransactions(recentTransactions)
                        .snapshotDate(ReportingClock.today())
                        .totalAccounts(accountSummaries.size())
                        .totalTransactions(totalTransactions)
                        .baseCurrency(baseCurrency) // Use user's preferred base currency
                        .build();

        log.info(
                "Dashboard summary generated for user {}: {} accounts, {} transactions, net worth {}",
                userId,
                accountSummaries.size(),
                totalTransactions,
                netWorthSummary.getNetWorth());

        return dashboard;
    }

    /**
     * Retrieves the net worth summary for the specified user.
     *
     * <p>This includes current assets, liabilities, net worth, and month-over-month change. If no
     * net worth snapshot exists for today, it calculates the current net worth on-the-fly.
     *
     * <p><b>Requirement REQ-2.8.1.1:</b> Display net worth and monthly change
     *
     * <p><b>Requirement REQ-3.1:</b> Performance – result is cached in {@code netWorthSummary} for
     * up to 15 minutes to avoid repeated snapshot writes and asset-valuation queries. The cache is
     * evicted by {@link org.openfinance.service.NetWorthService} whenever new data is saved.
     *
     * @param userId the ID of the user
     * @return net worth summary with monthly change statistics
     * @throws IllegalArgumentException if userId is null
     */
    @Cacheable(value = "netWorthSummary", key = "#userId")
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public NetWorthSummary getNetWorthSummary(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Retrieving net worth summary for user {}", userId);

        // Always calculate/update today's snapshot to keep totals accurate after data
        // changes
        LocalDate today = ReportingClock.today();
        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () ->
                                        new IllegalArgumentException(
                                                "User not found with ID: " + userId));
        final String baseCurrency = defaultCurrencyProvider.resolve(user.getBaseCurrency());

        NetWorth currentNetWorth =
                netWorthService.saveNetWorthSnapshot(userId, today, baseCurrency);

        // Calculate monthly change
        NetWorthService.NetWorthChange monthlyChange =
                netWorthService.calculateMonthlyChange(userId);

        // Build summary
        return NetWorthSummary.builder()
                .date(currentNetWorth.getSnapshotDate())
                .totalAssets(currentNetWorth.getTotalAssets())
                .totalLiabilities(currentNetWorth.getTotalLiabilities())
                .netWorth(currentNetWorth.getNetWorth())
                // BUG-001 fix: only set change values when there is prior comparison data
                .monthlyChangeAmount(monthlyChange.hasComparison() ? monthlyChange.amount() : null)
                .monthlyChangePercentage(
                        monthlyChange.hasComparison() ? monthlyChange.percentage() : null)
                .currency(currentNetWorth.getCurrency())
                .build();
    }

    /**
     * Retrieves a list of account summaries for the specified user.
     *
     * <p>Account names and descriptions are decrypted using the provided encryption key. Accounts
     * are sorted by balance descending (highest balance first). Only active accounts are included.
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decryption
     * @return list of account summaries sorted by balance descending
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Cacheable(value = "accountSummaries", key = "#userId")
    public List<AccountSummary> getAccountSummaries(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Retrieving account summaries for user {}", userId);

        List<Account> accounts = accountRepository.findByUserIdAndIsActive(userId, true);

        List<AccountSummary> summaries =
                accounts.stream()
                        .map(account -> mapToAccountSummary(account))
                        .sorted(
                                (a, b) ->
                                        b.getBalance().compareTo(a.getBalance())) // Sort by balance
                        // descending
                        .collect(Collectors.toList());

        log.debug("Retrieved {} account summaries for user {}", summaries.size(), userId);

        return summaries;
    }

    /**
     * Retrieves the most recent transactions for the specified user.
     *
     * <p>This method fetches the {@code limit} most recent transactions for the user and returns
     * them as a list of {@link TransactionResponse} DTOs. Sensitive fields (description, notes,
     * account/category names) are decrypted using the provided {@code encryptionKey}.
     *
     * <p><b>Performance Optimization (REQ-3.1):</b> To avoid the N+1 query problem, this method
     * batch-loads all associated {@link Account} and {@link Category} entities in two single
     * database round-trips using {@code findAllByIds}, rather than issuing a separate query for
     * each transaction.
     *
     * @param userId the ID of the user
     * @param limit the maximum number of transactions to retrieve
     * @param encryptionKey the AES-256 key for decrypting sensitive fields
     * @return list of recent transactions with decrypted fields and populated names
     * @throws IllegalArgumentException if userId is null, encryptionKey is null, or limit <= 0
     */
    public List<TransactionResponse> getRecentTransactions(Long userId, int limit) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (limit <= 0) {
            throw new IllegalArgumentException("Limit must be positive");
        }

        log.debug("Retrieving {} recent transactions for user {}", limit, userId);

        org.springframework.data.domain.Pageable pageable =
                org.springframework.data.domain.PageRequest.of(
                        0,
                        limit,
                        org.springframework.data.domain.Sort.by(
                                org.springframework.data.domain.Sort.Direction.DESC, "date"));
        List<Transaction> transactions =
                transactionRepository.findByUserId(userId, pageable).getContent();

        // Requirement REQ-3.1: Performance – batch-load accounts and categories
        // in two queries instead of N+1 per-row lookups.
        Set<Long> accountIds =
                transactions.stream()
                        .flatMap(
                                t ->
                                        t.getToAccountId() != null
                                                ? java.util.stream.Stream.of(
                                                        t.getAccountId(), t.getToAccountId())
                                                : java.util.stream.Stream.of(t.getAccountId()))
                        .collect(Collectors.toSet());

        Map<Long, Account> accountMap =
                accountIds.isEmpty()
                        ? Map.of()
                        : accountRepository.findAllByIds(accountIds).stream()
                                .collect(Collectors.toMap(Account::getId, Function.identity()));

        Set<Long> categoryIds =
                transactions.stream()
                        .filter(t -> t.getCategoryId() != null)
                        .map(Transaction::getCategoryId)
                        .collect(Collectors.toSet());

        Map<Long, Category> categoryMap =
                categoryIds.isEmpty()
                        ? Map.of()
                        : categoryRepository.findAllByIds(categoryIds).stream()
                                .collect(Collectors.toMap(Category::getId, Function.identity()));

        List<TransactionResponse> responses =
                transactions.stream()
                        .map(
                                transaction -> {
                                    TransactionResponse response =
                                            transactionMapper.toResponse(transaction);

                                    // Fields already decrypted by JPA converter
                                    if (transaction.getDescription() != null
                                            && !transaction.getDescription().isBlank()) {
                                        response.setDescription(transaction.getDescription());
                                    }
                                    if (transaction.getNotes() != null
                                            && !transaction.getNotes().isBlank()) {
                                        response.setNotes(transaction.getNotes());
                                    }
                                    // Payee is stored in plaintext and should NOT be decrypted
                                    response.setPayee(transaction.getPayee());

                                    // Populate denormalized account name using pre-loaded map (no
                                    // extra query)
                                    Account account = accountMap.get(transaction.getAccountId());
                                    if (account != null) {
                                        if (account.getName() != null
                                                && !account.getName().isBlank()) {
                                            response.setAccountName(account.getName());
                                        }
                                    } else {
                                        response.setAccountName(
                                                "Account #" + transaction.getAccountId());
                                    }

                                    // Populate denormalized destination account name for transfers
                                    if (transaction.getToAccountId() != null) {
                                        Account toAccount =
                                                accountMap.get(transaction.getToAccountId());
                                        if (toAccount != null
                                                && toAccount.getName() != null
                                                && !toAccount.getName().isBlank()) {
                                            response.setToAccountName(toAccount.getName());
                                        }
                                    }

                                    // Populate denormalized category fields using pre-loaded map
                                    // (no extra query)
                                    if (transaction.getCategoryId() != null) {
                                        Category category =
                                                categoryMap.get(transaction.getCategoryId());
                                        if (category != null) {
                                            String categoryName = category.getName();
                                            response.setCategoryName(categoryName);
                                            response.setCategoryIcon(category.getIcon());
                                            response.setCategoryColor(category.getColor());
                                        }
                                    }

                                    return response;
                                })
                        .collect(Collectors.toList());

        log.debug("Retrieved {} recent transactions for user {}", responses.size(), userId);

        return responses;
    }

    /**
     * Calculates cash flow for the specified user and time period.
     *
     * <p>Cash flow shows the balance between income and expenses:
     *
     * <ul>
     *   <li><b>Income:</b> Sum of all INCOME transactions in the period
     *   <li><b>Expenses:</b> Sum of all EXPENSE transactions in the period
     *   <li><b>Net Cash Flow:</b> Income - Expenses (positive = surplus, negative = deficit)
     * </ul>
     *
     * <p><b>Requirement REQ-2.8.1.2:</b> Display monthly income vs. expenses
     *
     * @param userId the ID of the user
     * @param period the time period in days (e.g., 30 for last 30 days)
     * @return map with keys "income", "expenses", "netCashFlow" (all as BigDecimal)
     * @throws IllegalArgumentException if userId is null or period <= 0
     */
    @Cacheable(value = "cashFlow", key = "#userId + '_' + #period")
    public Map<String, BigDecimal> getCashFlow(Long userId, int period) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (period <= 0) {
            throw new IllegalArgumentException("Period must be positive");
        }

        log.debug("Calculating cash flow for user {} over {} days", userId, period);

        LocalDate endDate = ReportingClock.today();
        LocalDate startDate = endDate.minusDays(period - 1L);

        // Get all transactions in the period
        List<Transaction> transactions =
                transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate);

        // Look up user's base currency for conversion
        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () -> new IllegalArgumentException("User not found: " + userId));
        final String cashFlowBase = defaultCurrencyProvider.resolve(user.getBaseCurrency());

        // Calculate income and expenses (convert each transaction to base currency).
        // Internal transfer legs (transferId != null) are excluded — moving money
        // between
        // your own accounts is not real income or expense.
        BigDecimal income =
                transactions.stream()
                        .filter(
                                t ->
                                        t.getType() == TransactionType.INCOME
                                                && !t.getIsDeleted()
                                                && t.isCashMovement()
                                                && t.getTransferId() == null)
                        .map(
                                t ->
                                        convertToBase(
                                                t.getAmount(),
                                                t.getCurrency(),
                                                cashFlowBase,
                                                t.getDate()))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal expenses =
                transactions.stream()
                        .filter(
                                t ->
                                        t.getType() == TransactionType.EXPENSE
                                                && !t.getIsDeleted()
                                                && t.isCashMovement()
                                                && t.getTransferId() == null)
                        .map(
                                t ->
                                        convertToBase(
                                                t.getAmount(),
                                                t.getCurrency(),
                                                cashFlowBase,
                                                t.getDate()))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal netCashFlow = income.subtract(expenses);

        Map<String, BigDecimal> cashFlow = new HashMap<>();
        cashFlow.put("income", income);
        cashFlow.put("expenses", expenses);
        cashFlow.put("netCashFlow", netCashFlow);

        log.info(
                "Cash flow for user {} ({}d): income={}, expenses={}, net={}",
                userId,
                period,
                income,
                expenses,
                netCashFlow);

        return cashFlow;
    }

    /**
     * Calculates cash flow for the specified user between two explicit dates. Not cached – used for
     * custom date range requests.
     */
    public Map<String, BigDecimal> getCashFlow(
            Long userId, LocalDate startDate, LocalDate endDate) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (startDate == null || endDate == null) {
            throw new IllegalArgumentException("Start and end dates cannot be null");
        }

        log.debug("Calculating cash flow for user {} from {} to {}", userId, startDate, endDate);

        List<Transaction> transactions =
                transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate);

        User cfUser =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () -> new IllegalArgumentException("User not found: " + userId));
        final String cfBase = defaultCurrencyProvider.resolve(cfUser.getBaseCurrency());

        // Internal transfer legs (transferId != null) are excluded from cash flow.
        BigDecimal income =
                transactions.stream()
                        .filter(
                                t ->
                                        t.getType() == TransactionType.INCOME
                                                && !t.getIsDeleted()
                                                && t.isCashMovement()
                                                && t.getTransferId() == null)
                        .map(
                                t ->
                                        convertToBase(
                                                t.getAmount(),
                                                t.getCurrency(),
                                                cfBase,
                                                t.getDate()))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal expenses =
                transactions.stream()
                        .filter(
                                t ->
                                        t.getType() == TransactionType.EXPENSE
                                                && !t.getIsDeleted()
                                                && t.isCashMovement()
                                                && t.getTransferId() == null)
                        .map(
                                t ->
                                        convertToBase(
                                                t.getAmount(),
                                                t.getCurrency(),
                                                cfBase,
                                                t.getDate()))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        Map<String, BigDecimal> cashFlow = new HashMap<>();
        cashFlow.put("income", income);
        cashFlow.put("expenses", expenses);
        cashFlow.put("netCashFlow", income.subtract(expenses));

        log.info(
                "Cash flow for user {} ({} to {}): income={}, expenses={}, net={}",
                userId,
                startDate,
                endDate,
                income,
                expenses,
                income.subtract(expenses));

        return cashFlow;
    }

    /**
     * Calculates daily cash flow for a specific month.
     *
     * @param userId the ID of the user
     * @param year the year
     * @param month the month (1-12)
     * @return list of daily cash flows
     */
    public List<org.openfinance.dto.DailyCashFlow> getDailyCashFlow(
            Long userId, int year, int month) {
        return getCashFlowHistory(userId, CashFlowGranularity.DAY, year, month).stream()
                .map(
                        p ->
                                new org.openfinance.dto.DailyCashFlow(
                                        p.getDate(), p.getIncome(), p.getExpense()))
                .toList();
    }

    /**
     * Daily totals for a month, monthly totals for a year, or yearly totals for the ten years
     * ending in the requested year. Empty periods are included in chronological order.
     */
    public List<CashFlowPeriod> getCashFlowHistory(
            Long userId, CashFlowGranularity granularity, int year, int month) {
        if (userId == null || granularity == null) {
            throw new IllegalArgumentException("User ID and cash flow granularity are required");
        }
        if (year < 1 || year > 9999 || (granularity == CashFlowGranularity.YEAR && year < 10)) {
            throw new IllegalArgumentException("Invalid cash flow year");
        }
        if (month < 1 || month > 12) {
            throw new IllegalArgumentException("Month must be between 1 and 12");
        }
        LocalDate start =
                switch (granularity) {
                    case DAY -> LocalDate.of(year, month, 1);
                    case MONTH -> LocalDate.of(year, 1, 1);
                    case YEAR -> LocalDate.of(year - 9, 1, 1);
                };
        LocalDate end =
                granularity == CashFlowGranularity.DAY
                        ? YearMonth.of(year, month).atEndOfMonth()
                        : LocalDate.of(year, 12, 31);
        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () -> new IllegalArgumentException("User not found: " + userId));
        String baseCurrency = defaultCurrencyProvider.resolve(user.getBaseCurrency());
        Map<LocalDate, CashFlowPeriod> periods = new TreeMap<>();
        for (LocalDate date = start;
                !date.isAfter(end);
                date = nextCashFlowPeriod(date, granularity)) {
            periods.put(date, new CashFlowPeriod(date, BigDecimal.ZERO, BigDecimal.ZERO));
        }
        aggregateCashFlow(userId, start, end, granularity, baseCurrency, periods);
        return new ArrayList<>(periods.values());
    }

    private void aggregateCashFlow(
            Long userId,
            LocalDate start,
            LocalDate end,
            CashFlowGranularity granularity,
            String baseCurrency,
            Map<LocalDate, CashFlowPeriod> periods) {
        for (Transaction transaction :
                transactionRepository.findByUserIdAndDateBetween(userId, start, end)) {
            if (Boolean.TRUE.equals(transaction.getIsDeleted())
                    || !transaction.isCashMovement()
                    || transaction.getTransferId() != null
                    || (transaction.getType() != TransactionType.INCOME
                            && transaction.getType() != TransactionType.EXPENSE)) {
                continue;
            }
            LocalDate date =
                    switch (granularity) {
                        case DAY -> transaction.getDate();
                        case MONTH -> transaction.getDate().withDayOfMonth(1);
                        case YEAR -> transaction.getDate().withDayOfYear(1);
                    };
            CashFlowPeriod period = periods.get(date);
            BigDecimal converted =
                    convertToBase(
                            transaction.getAmount(),
                            transaction.getCurrency(),
                            baseCurrency,
                            transaction.getDate());
            if (transaction.getType() == TransactionType.INCOME) {
                period.setIncome(period.getIncome().add(converted));
            } else {
                period.setExpense(period.getExpense().add(converted));
            }
        }
    }

    private LocalDate nextCashFlowPeriod(LocalDate date, CashFlowGranularity granularity) {
        return switch (granularity) {
            case DAY -> date.plusDays(1);
            case MONTH -> date.plusMonths(1);
            case YEAR -> date.plusYears(1);
        };
    }

    /**
     * Calculates spending breakdown by category for the specified user and time period.
     *
     * <p>This method groups all EXPENSE transactions by category and sums the amounts. Only
     * non-deleted expense transactions are included. Results are sorted by amount descending
     * (highest spending first).
     *
     * <p><b>Requirement REQ-2.8.1.1:</b> Dashboard displays spending by category
     *
     * @param userId the ID of the user
     * @param period the time period in days (e.g., 30 for last 30 days)
     * @return map of category name to total spending amount, sorted by amount descending
     * @throws IllegalArgumentException if userId is null or period <= 0
     */
    @Cacheable(value = "spendingByCategory", key = "#userId + '_' + #period")
    public Map<String, BigDecimal> getSpendingByCategory(Long userId, int period) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (period <= 0) {
            throw new IllegalArgumentException("Period must be positive");
        }

        log.debug("Calculating spending by category for user {} over {} days", userId, period);

        LocalDate endDate = ReportingClock.today();
        LocalDate startDate = endDate.minusDays(period - 1L);

        // Get all expense transactions in the period (excluding internal transfer legs,
        // which are not real spending).
        List<Transaction> expenses =
                transactionRepository
                        .findByUserIdAndDateBetween(userId, startDate, endDate)
                        .stream()
                        .filter(
                                t ->
                                        t.getType() == TransactionType.EXPENSE
                                                && !t.getIsDeleted()
                                                && t.isCashMovement()
                                                && t.getTransferId() == null)
                        .collect(Collectors.toList());

        Map<String, BigDecimal> spendingByCategory = categoryTotals(userId, expenses);

        // Sort by amount descending
        Map<String, BigDecimal> sortedSpending =
                spendingByCategory.entrySet().stream()
                        .sorted((e1, e2) -> e2.getValue().compareTo(e1.getValue()))
                        .collect(
                                Collectors.toMap(
                                        Map.Entry::getKey,
                                        Map.Entry::getValue,
                                        (e1, e2) -> e1,
                                        java.util.LinkedHashMap::new));

        log.info(
                "Spending by category for user {} ({}d): {} categories, total={}",
                userId,
                period,
                sortedSpending.size(),
                sortedSpending.values().stream().reduce(BigDecimal.ZERO, BigDecimal::add));

        return sortedSpending;
    }

    /**
     * Calculates spending breakdown by category between two explicit dates. Not cached – used for
     * custom date range requests.
     */
    public Map<String, BigDecimal> getSpendingByCategory(
            Long userId, LocalDate startDate, LocalDate endDate) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (startDate == null || endDate == null) {
            throw new IllegalArgumentException("Start and end dates cannot be null");
        }

        log.debug(
                "Calculating spending by category for user {} from {} to {}",
                userId,
                startDate,
                endDate);

        // Exclude internal transfer legs — they are not real spending.
        List<Transaction> expenses =
                transactionRepository
                        .findByUserIdAndDateBetween(userId, startDate, endDate)
                        .stream()
                        .filter(
                                t ->
                                        t.getType() == TransactionType.EXPENSE
                                                && !t.getIsDeleted()
                                                && t.isCashMovement()
                                                && t.getTransferId() == null)
                        .collect(Collectors.toList());

        Map<String, BigDecimal> spendingByCategory = categoryTotals(userId, expenses);

        return spendingByCategory.entrySet().stream()
                .sorted((a, b) -> b.getValue().compareTo(a.getValue()))
                .collect(
                        Collectors.toMap(
                                Map.Entry::getKey,
                                Map.Entry::getValue,
                                (a, b) -> a,
                                java.util.LinkedHashMap::new));
    }

    /**
     * Builds Cashflow Sankey diagram data for the specified user and time period.
     *
     * <p>Groups INCOME transactions by category (or "Uncategorized") to produce income source
     * nodes, and groups EXPENSE transactions by resolved category name to produce expense category
     * nodes. Surplus (or deficit) is computed as totalIncome − totalExpenses.
     *
     * @param userId the ID of the user
     * @param period the time period in days (e.g., 30 for last 30 days)
     * @param encryptionKey the AES-256 key for decrypting user category names
     * @return CashflowSankeyDto with income sources, expense categories and surplus
     * @throws IllegalArgumentException if userId is null or period &lt;= 0
     */
    @Cacheable(
            value = "cashflowSankey",
            key =
                    "#userId + '_' + #period + '_' + T(org.springframework.context.i18n.LocaleContextHolder).getLocale().toLanguageTag()")
    public CashflowSankeyDto getCashflowSankey(Long userId, int period) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (period <= 0) {
            throw new IllegalArgumentException("Period must be positive");
        }

        log.debug("Building cashflow sankey for user {} over {} days", userId, period);

        LocalDate endDate = ReportingClock.today();
        LocalDate startDate = endDate.minusDays(period - 1L);
        return buildCashflowSankey(userId, startDate, endDate, period);
    }

    /**
     * Builds Cashflow Sankey diagram data between two explicit dates. Not cached – used for custom
     * date range requests.
     */
    public CashflowSankeyDto getCashflowSankey(
            Long userId, LocalDate startDate, LocalDate endDate) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (startDate == null || endDate == null) {
            throw new IllegalArgumentException("Start and end dates cannot be null");
        }
        int period = (int) java.time.temporal.ChronoUnit.DAYS.between(startDate, endDate);
        return buildCashflowSankey(userId, startDate, endDate, period);
    }

    private CashflowSankeyDto buildCashflowSankey(
            Long userId, LocalDate startDate, LocalDate endDate, int period) {
        List<Transaction> transactions =
                transactionRepository
                        .findByUserIdAndDateBetween(userId, startDate, endDate)
                        .stream()
                        .filter(t -> !t.getIsDeleted())
                        .collect(Collectors.toList());

        // Look up base currency for conversion
        User sankeyUser =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () -> new IllegalArgumentException("User not found: " + userId));

        Map<String, BigDecimal> incomeByCategoryKey =
                categoryTotals(
                        userId,
                        transactions.stream()
                                .filter(t -> t.getType() == TransactionType.INCOME)
                                .toList());
        Map<String, BigDecimal> expenseByCategoryKey =
                categoryTotals(
                        userId,
                        transactions.stream()
                                .filter(t -> t.getType() == TransactionType.EXPENSE)
                                .toList());

        // ── Resolve category key → display name + color/icon ─────────────────
        java.util.function.Function<String, org.openfinance.entity.Category> resolveCategory =
                key -> {
                    if (key.startsWith("Category_")) {
                        try {
                            Long catId = Long.parseLong(key.substring("Category_".length()));
                            return categoryRepository.findById(catId).orElse(null);
                        } catch (NumberFormatException e) {
                            return null;
                        }
                    }
                    return null;
                };

        java.util.function.Function<String, Long> resolveCategoryId =
                key -> {
                    if (key != null && key.startsWith("Category_")) {
                        try {
                            return Long.parseLong(key.substring("Category_".length()));
                        } catch (NumberFormatException e) {
                            return null;
                        }
                    }
                    return null;
                };

        java.util.function.BiFunction<String, org.openfinance.entity.Category, String> resolveName =
                (key, cat) -> {
                    java.util.Locale locale =
                            org.springframework.context.i18n.LocaleContextHolder.getLocale();
                    String uncategorized =
                            messageSource.getMessage(
                                    "category.uncategorized", null, "Uncategorized", locale);
                    if (cat == null) return uncategorized;
                    if (Boolean.TRUE.equals(cat.getIsSystem()) && cat.getNameKey() != null) {
                        return messageSource.getMessage(
                                cat.getNameKey(), null, cat.getName(), locale);
                    }
                    if (cat.getName() != null && !cat.getName().isBlank()) {
                        return cat.getName();
                    }
                    return uncategorized;
                };

        // Build income source nodes
        List<CashflowSankeyDto.FlowNode> incomeSources =
                incomeByCategoryKey.entrySet().stream()
                        .sorted((a, b) -> b.getValue().compareTo(a.getValue()))
                        .map(
                                entry -> {
                                    org.openfinance.entity.Category cat =
                                            resolveCategory.apply(entry.getKey());
                                    String name = resolveName.apply(entry.getKey(), cat);
                                    return CashflowSankeyDto.FlowNode.builder()
                                            .name(name)
                                            .amount(entry.getValue())
                                            .categoryId(resolveCategoryId.apply(entry.getKey()))
                                            .color(cat != null ? cat.getColor() : null)
                                            .icon(cat != null ? cat.getIcon() : null)
                                            .build();
                                })
                        .collect(Collectors.toList());

        // Build expense category nodes
        List<CashflowSankeyDto.FlowNode> expenseCategories =
                expenseByCategoryKey.entrySet().stream()
                        .sorted((a, b) -> b.getValue().compareTo(a.getValue()))
                        .map(
                                entry -> {
                                    org.openfinance.entity.Category cat =
                                            resolveCategory.apply(entry.getKey());
                                    String name = resolveName.apply(entry.getKey(), cat);
                                    return CashflowSankeyDto.FlowNode.builder()
                                            .name(name)
                                            .amount(entry.getValue())
                                            .categoryId(resolveCategoryId.apply(entry.getKey()))
                                            .color(cat != null ? cat.getColor() : null)
                                            .icon(cat != null ? cat.getIcon() : null)
                                            .build();
                                })
                        .collect(Collectors.toList());

        BigDecimal totalIncome =
                incomeSources.stream()
                        .map(CashflowSankeyDto.FlowNode::getAmount)
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal totalExpenses =
                expenseCategories.stream()
                        .map(CashflowSankeyDto.FlowNode::getAmount)
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal surplus = totalIncome.subtract(totalExpenses);

        log.info(
                "Cashflow sankey for user {} ({}d): income={}, expenses={}, surplus={}",
                userId,
                period,
                totalIncome,
                totalExpenses,
                surplus);

        return CashflowSankeyDto.builder()
                .totalIncome(totalIncome)
                .totalExpenses(totalExpenses)
                .surplus(surplus)
                .incomeSources(incomeSources)
                .expenseCategories(expenseCategories)
                .period(period)
                .build();
    }

    /**
     * Gets asset allocation breakdown by type for portfolio visualization.
     *
     * <p>Returns a list of asset allocations showing the distribution of the user's portfolio
     * across different asset types (STOCK, CRYPTO, BOND, etc.). Each allocation includes:
     *
     * <ul>
     *   <li>Asset type and display name
     *   <li>Total value of assets in that type
     *   <li>Percentage of total portfolio
     *   <li>Count of individual assets
     * </ul>
     *
     * <p><b>Task 4.3.6:</b> Asset allocation chart component data
     *
     * <p><b>Requirement REQ-2.6.3:</b> Portfolio analytics and visualization
     *
     * @param userId the ID of the user
     * @return list of asset allocations sorted by value descending
     * @throws IllegalArgumentException if userId is null
     */
    @Cacheable(value = "assetAllocation", key = "#userId")
    public List<AssetAllocation> getAssetAllocation(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        log.debug("Calculating asset allocation for user {}", userId);

        // Get all assets for the user
        List<Asset> assets =
                assetRepository.findCurrentHoldingsByUserId(userId).stream()
                        .filter(
                                asset ->
                                        asset.getPurchaseDate() == null
                                                || !asset.getPurchaseDate()
                                                        .isAfter(ReportingClock.today()))
                        .toList();

        if (assets.isEmpty()) {
            log.debug("No assets found for user {}", userId);
            return List.of();
        }

        // Get user's base currency
        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () ->
                                        new IllegalArgumentException(
                                                "User not found with ID: " + userId));
        String baseCurrency = defaultCurrencyProvider.resolve(user.getBaseCurrency());

        // Calculate total portfolio value (converted to base currency)
        BigDecimal totalPortfolioValue =
                assets.stream()
                        .map(a -> convertToBase(a.getTotalValue(), a.getCurrency(), baseCurrency))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        if (totalPortfolioValue.compareTo(BigDecimal.ZERO) == 0) {
            log.debug("Total portfolio value is zero for user {}", userId);
            return List.of();
        }

        // Group assets by type and calculate allocation
        Map<AssetType, List<Asset>> assetsByType =
                assets.stream().collect(Collectors.groupingBy(Asset::getType));

        List<AssetAllocation> allocations =
                assetsByType.entrySet().stream()
                        .map(
                                entry -> {
                                    AssetType type = entry.getKey();
                                    List<Asset> typeAssets = entry.getValue();

                                    // Calculate total value for this asset type
                                    // (converted to base currency)
                                    BigDecimal typeValue =
                                            typeAssets.stream()
                                                    .map(
                                                            a ->
                                                                    convertToBase(
                                                                            a.getTotalValue(),
                                                                            a.getCurrency(),
                                                                            baseCurrency))
                                                    .reduce(BigDecimal.ZERO, BigDecimal::add);

                                    // Calculate percentage
                                    BigDecimal percentage =
                                            typeValue
                                                    .divide(
                                                            totalPortfolioValue,
                                                            4,
                                                            RoundingMode.HALF_UP)
                                                    .multiply(BigDecimal.valueOf(100))
                                                    .setScale(2, RoundingMode.HALF_UP);

                                    return AssetAllocation.builder()
                                            .type(type)
                                            .typeName(type.getDisplayName())
                                            .totalValue(typeValue)
                                            .percentage(percentage)
                                            .assetCount(typeAssets.size())
                                            .currency(baseCurrency)
                                            .build();
                                })
                        .sorted(
                                (a, b) ->
                                        b.getTotalValue()
                                                .compareTo(a.getTotalValue())) // Sort by value
                        // descending
                        .collect(Collectors.toList());

        log.info(
                "Asset allocation calculated for user {}: {} asset types, total value {}",
                userId,
                allocations.size(),
                totalPortfolioValue);

        return allocations;
    }

    /**
     * Gets portfolio performance metrics for dashboard cards with sparkline data.
     *
     * <p>Returns a list of performance metrics including:
     *
     * <ul>
     *   <li>Total portfolio value
     *   <li>Unrealized gains/losses
     *   <li>30-day return
     *   <li>Year-to-date return
     * </ul>
     *
     * Each metric includes historical data points for sparkline visualization.
     *
     * <p><b>Task 4.3.8:</b> Portfolio performance cards component data
     *
     * <p><b>Requirement REQ-2.6.3:</b> Portfolio performance analytics
     *
     * @param userId the ID of the user
     * @param period the number of days for sparkline history (default: 30)
     * @return list of portfolio performance metrics with sparkline data
     * @throws IllegalArgumentException if userId is null
     */
    @Cacheable(value = "portfolioPerformance", key = "#userId + '_' + #period")
    public List<PortfolioPerformance> getPortfolioPerformance(Long userId, int period) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        LocalDate endDate = ReportingClock.today();
        LocalDate startDate = endDate.minusDays(period - 1L);
        return buildPortfolioPerformance(userId, startDate, endDate);
    }

    /**
     * Calculates portfolio performance between two explicit dates. Not cached – used for custom
     * date range requests.
     */
    public List<PortfolioPerformance> getPortfolioPerformance(
            Long userId, LocalDate startDate, LocalDate endDate) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (startDate == null || endDate == null) {
            throw new IllegalArgumentException("Start and end dates cannot be null");
        }
        return buildPortfolioPerformance(userId, startDate, endDate);
    }

    private List<PortfolioPerformance> buildPortfolioPerformance(
            Long userId, LocalDate startDate, LocalDate endDate) {
        log.debug(
                "Calculating portfolio performance for user {} from {} to {}",
                userId,
                startDate,
                endDate);

        // Get all assets for the user
        List<Asset> assets =
                assetRepository.findCurrentHoldingsByUserId(userId).stream()
                        .filter(
                                asset ->
                                        asset.getAcquisitionType()
                                                != org.openfinance.entity.AcquisitionType.PLANNED)
                        .filter(
                                asset ->
                                        asset.getPurchaseDate() == null
                                                || !asset.getPurchaseDate()
                                                        .isAfter(ReportingClock.today()))
                        .toList();

        if (assets.isEmpty()) {
            log.debug("No assets found for user {}", userId);
            return List.of();
        }

        // Get user's base currency
        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () ->
                                        new IllegalArgumentException(
                                                "User not found with ID: " + userId));
        String baseCurrency = defaultCurrencyProvider.resolve(user.getBaseCurrency());

        // Calculate total portfolio value and cost (converted to base currency)
        BigDecimal totalValue =
                assets.stream()
                        .map(a -> convertToBase(a.getTotalValue(), a.getCurrency(), baseCurrency))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal totalCost =
                assets.stream()
                        .map(
                                a ->
                                        convertToBase(
                                                assetService.getCostBasis(a),
                                                a.getCurrency(),
                                                baseCurrency))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        BigDecimal unrealizedGain = totalValue.subtract(totalCost);
        BigDecimal unrealizedGainPercentage =
                totalCost.compareTo(BigDecimal.ZERO) > 0
                        ? unrealizedGain
                                .divide(totalCost, 4, RoundingMode.HALF_UP)
                                .multiply(BigDecimal.valueOf(100))
                                .setScale(2, RoundingMode.HALF_UP)
                        : BigDecimal.ZERO;

        // Net-worth snapshots include cash and asset contributions. They cannot measure
        // portfolio performance. Leave period returns unavailable until portfolio cash flows
        // and valuations are tracked independently; the current unrealized gain remains exact.
        List<PortfolioPerformance.HistoricalDataPoint> sparklineData = List.of();
        BigDecimal periodChange = null;
        BigDecimal periodChangePercentage = null;

        // Build performance metrics
        List<PortfolioPerformance> performances =
                List.of(
                        // Total Value
                        PortfolioPerformance.builder()
                                .label("Total Value")
                                .currentValue(totalValue)
                                .changeAmount(periodChange)
                                .changePercentage(periodChangePercentage)
                                .currency(baseCurrency)
                                .sparklineData(sparklineData)
                                .build(),

                        // Unrealized Gain/Loss
                        PortfolioPerformance.builder()
                                .label("Unrealized Gain")
                                .currentValue(unrealizedGain)
                                .changeAmount(unrealizedGain)
                                .changePercentage(unrealizedGainPercentage)
                                .currency(baseCurrency)
                                .sparklineData(List.of()) // No historical data for gain/loss yet
                                .build(),

                        // Total Cost Basis
                        PortfolioPerformance.builder()
                                .label("Cost Basis")
                                .currentValue(totalCost)
                                .changeAmount(BigDecimal.ZERO)
                                .changePercentage(BigDecimal.ZERO)
                                .currency(baseCurrency)
                                .sparklineData(List.of())
                                .build());

        log.info(
                "Portfolio performance calculated for user {}: total value {}, unrealized gain {}",
                userId,
                totalValue,
                unrealizedGain);

        return performances;
    }

    /**
     * Maps an Account entity to an AccountSummary DTO with decrypted fields.
     *
     * @param account the account entity
     * @param encryptionKey the encryption key for decryption
     * @return account summary with decrypted data
     */
    private AccountSummary mapToAccountSummary(Account account) {
        // Fields already decrypted by JPA converter
        String decryptedName = account.getName();
        String decryptedDescription = account.getDescription();

        return AccountSummary.builder()
                .id(account.getId())
                .name(decryptedName)
                .type(account.getType())
                .balance(account.getBalance())
                .currency(account.getCurrency())
                .isActive(account.getIsActive())
                .description(decryptedDescription)
                .build();
    }

    /**
     * Current debt obligations, latest recorded salary and historical monthly cash-flow averages.
     */
    @Cacheable(value = "borrowingCapacity", key = "#userId")
    public BorrowingCapacity getBorrowingCapacity(Long userId) {
        if (userId == null) throw new IllegalArgumentException("User ID cannot be null");
        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () ->
                                        new IllegalArgumentException(
                                                "User not found with ID: " + userId));
        String baseCurrency = defaultCurrencyProvider.resolve(user.getBaseCurrency());

        BorrowingHistory history = borrowingHistory(userId, baseCurrency);
        BigDecimal monthlyIncome = history.monthlyIncome();

        List<Liability> liabilities = liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId);
        List<BigDecimal> debtPayments =
                liabilities.stream().map(liabilityService::effectiveMonthlyPayment).toList();
        boolean debtPaymentsComplete = debtPayments.stream().allMatch(java.util.Objects::nonNull);
        BigDecimal monthlyDebtPayments = BigDecimal.ZERO;
        for (int i = 0; i < liabilities.size(); i++) {
            if (debtPayments.get(i) != null)
                monthlyDebtPayments =
                        monthlyDebtPayments.add(
                                convertToBase(
                                        debtPayments.get(i),
                                        liabilities.get(i).getCurrency(),
                                        baseCurrency));
        }

        BigDecimal debtToIncomeRatio =
                monthlyIncome.compareTo(BigDecimal.ZERO) > 0
                        ? monthlyDebtPayments
                                .divide(monthlyIncome, 4, RoundingMode.HALF_UP)
                                .multiply(BigDecimal.valueOf(100))
                                .setScale(2, RoundingMode.HALF_UP)
                        : BigDecimal.ZERO;

        String country =
                userSettingsRepository
                        .findByUserId(userId)
                        .map(UserSettings::getCountry)
                        .map(String::strip)
                        .orElse(null);
        int ceilingPercent = "FR".equalsIgnoreCase(country) ? 35 : 40;
        BigDecimal maxMonthlyDebt = monthlyIncome.multiply(BigDecimal.valueOf(ceilingPercent, 2));
        BigDecimal monthlyPayment =
                debtPaymentsComplete
                        ? maxMonthlyDebt
                                .subtract(monthlyDebtPayments)
                                .max(BigDecimal.ZERO)
                                .setScale(MoneyPrecision.scale(baseCurrency), RoundingMode.DOWN)
                        : BigDecimal.ZERO;
        BorrowingEstimate estimate = borrowingEstimate(monthlyPayment, baseCurrency, country);

        String financialHealthStatus;
        if (!debtPaymentsComplete || monthlyIncome.compareTo(BigDecimal.ZERO) == 0) {
            financialHealthStatus = "INSUFFICIENT_DATA";
        } else if (debtToIncomeRatio.compareTo(
                        businessRules.getDebtToIncome().getExcellentMaxPercent())
                <= 0) {
            financialHealthStatus = "EXCELLENT";
        } else if (debtToIncomeRatio.compareTo(businessRules.getDebtToIncome().getGoodMaxPercent())
                <= 0) {
            financialHealthStatus = "GOOD";
        } else if (debtToIncomeRatio.compareTo(businessRules.getDebtToIncome().getFairMaxPercent())
                <= 0) {
            financialHealthStatus = "FAIR";
        } else {
            financialHealthStatus = "POOR";
        }

        return BorrowingCapacity.builder()
                .monthlyIncome(monthlyIncome)
                .salaryPaymentDate(history.salaryDate())
                .debtToIncomeCeilingPercent(ceilingPercent)
                .monthlyExpenses(history.monthlyExpenses())
                .monthlyDebtPayments(monthlyDebtPayments)
                .debtPaymentsComplete(debtPaymentsComplete)
                .debtToIncomeRatio(debtToIncomeRatio)
                .recommendedMaxBorrowing(monthlyPayment)
                .availableBorrowingCapacity(estimate.principal())
                .estimatedTotalRepayable(estimate.totalRepayable())
                .borrowingRatePercent(estimate.annualRatePercent())
                .borrowingRateFallback(estimate.fallbackRate())
                .borrowingLoanType(estimate.loanType())
                .borrowingTermYears(estimate.years())
                .financialHealthStatus(financialHealthStatus)
                .currency(baseCurrency)
                .analysisPeriod(history.days())
                .analysisMonths(history.months())
                .build();
    }

    private BorrowingEstimate borrowingEstimate(
            BigDecimal monthlyPayment, String currency, String country) {
        BigDecimal eurosPerCurrencyUnit = null;
        if (monthlyPayment.signum() > 0
                && businessRules.getDebtToIncome().getBorrowingTermYears() == null) {
            try {
                eurosPerCurrencyUnit =
                        "EUR".equalsIgnoreCase(currency)
                                ? BigDecimal.ONE
                                : exchangeRateService.getExchangeRate(currency, "EUR", null);
            } catch (IllegalStateException | IllegalArgumentException unavailable) {
                log.debug(
                        "Using the default illustrative loan term because {} has no EUR quote",
                        currency);
            }
        }
        return BorrowingEstimate.calculate(
                monthlyPayment,
                eurosPerCurrencyUnit,
                businessRules.getDebtToIncome(),
                countryBorrowingRates.forCountry(country));
    }

    private record BorrowingHistory(
            BigDecimal monthlyIncome,
            BigDecimal monthlyExpenses,
            int months,
            int days,
            LocalDate salaryDate) {}

    private BorrowingHistory borrowingHistory(Long userId, String baseCurrency) {
        LocalDate today = ReportingClock.today();
        SalaryPayment salary = latestSalaryPayment(userId, baseCurrency, today);
        List<Transaction> history =
                transactionRepository.findByUserIdAndIsDeletedFalseAndDateLessThanEqual(
                        userId, today);
        BigDecimal income = BigDecimal.ZERO;
        BigDecimal expenses = BigDecimal.ZERO;
        LocalDate first = null;
        LocalDate last = null;
        for (Transaction transaction : history) {
            if (!transaction.isCashMovement() || transaction.getTransferId() != null) continue;
            boolean isIncome =
                    transaction.getType() == TransactionType.INCOME
                            && transaction.getMovementType()
                                    != org.openfinance.entity.MovementType.DISBURSEMENT;
            if (!isIncome && transaction.getType() != TransactionType.EXPENSE) continue;
            LocalDate date = transaction.getDate();
            if (!isIncome || salary == null) {
                BigDecimal amount =
                        convertToBase(
                                transaction.getAmount(),
                                transaction.getCurrency(),
                                baseCurrency,
                                date);
                if (isIncome) income = income.add(amount);
                else expenses = expenses.add(amount);
            }
            if (first == null || date.isBefore(first)) first = date;
            if (last == null || date.isAfter(last)) last = date;
        }
        if (first == null)
            return new BorrowingHistory(BigDecimal.ZERO, BigDecimal.ZERO, 0, 0, null);
        int months =
                Math.toIntExact(
                        ChronoUnit.MONTHS.between(YearMonth.from(first), YearMonth.from(last)) + 1);
        int days = Math.toIntExact(ChronoUnit.DAYS.between(first, last) + 1);
        BigDecimal divisor = BigDecimal.valueOf(months);
        return new BorrowingHistory(
                salary != null
                        ? salary.amount()
                        : income.divide(
                                divisor,
                                org.openfinance.util.MoneyPrecision.CALCULATION_SCALE,
                                RoundingMode.HALF_UP),
                expenses.divide(
                        divisor,
                        org.openfinance.util.MoneyPrecision.CALCULATION_SCALE,
                        RoundingMode.HALF_UP),
                months,
                days,
                salary == null ? null : salary.date());
    }

    private record SalaryPayment(LocalDate date, BigDecimal amount) {}

    private SalaryPayment latestSalaryPayment(Long userId, String baseCurrency, LocalDate today) {
        Set<Long> categories =
                categoryRepository.findByUserId(userId).stream()
                        .filter(
                                c ->
                                        "category.salary".equals(c.getNameKey())
                                                || SALARY_CATEGORY_NAMES.contains(
                                                        c.getName()
                                                                .strip()
                                                                .toLowerCase(Locale.ROOT)))
                        .map(Category::getId)
                        .collect(Collectors.toSet());
        if (categories.isEmpty()) return null;
        List<Transaction> matches =
                transactionRepository.findSalaryPayments(
                        userId, today, categories, Pageable.ofSize(1));
        if (matches.isEmpty()) return null;
        Transaction payment = matches.getFirst();
        List<TransactionSplit> splits =
                transactionSplitRepository.findByTransactionIdOrderById(payment.getId());
        BigDecimal paid =
                splits.isEmpty()
                        ? payment.getAmount()
                        : splits.stream()
                                .filter(split -> categories.contains(split.getCategoryId()))
                                .map(TransactionSplit::getAmount)
                                .reduce(BigDecimal.ZERO, BigDecimal::add);
        return new SalaryPayment(
                payment.getDate(),
                convertToBase(paid, payment.getCurrency(), baseCurrency, payment.getDate()));
    }

    /**
     * Gets net worth allocation breakdown for portfolio visualization.
     *
     * <p>Returns the distribution of the user's net worth across different categories:
     *
     * <ul>
     *   <li>Cash & Savings: CHECKING, SAVINGS, CASH accounts
     *   <li>Investments: INVESTMENT, BROKERAGE accounts + investment assets
     *   <li>Real Estate: REAL_ESTATE assets and properties
     *   <li>Other Assets: Remaining asset types
     *   <li>Mortgages: MORTGAGE liabilities
     *   <li>Loans: LOAN, AUTO_LOAN, STUDENT_LOAN liabilities
     *   <li>Credit Cards: CREDIT_CARD liabilities
     *   <li>Other Liabilities: Remaining liability types
     * </ul>
     *
     * @param userId the ID of the user
     * @param encryptionKey the encryption key for decrypting sensitive data
     * @return list of net worth allocations sorted by absolute value descending
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Cacheable(value = "networthAllocation", key = "#userId")
    public List<NetWorthAllocation> getNetWorthAllocation(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Calculating net worth allocation for user {}", userId);

        // Get user's base currency
        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () ->
                                        new IllegalArgumentException(
                                                "User not found with ID: " + userId));
        String baseCurrency = defaultCurrencyProvider.resolve(user.getBaseCurrency());

        Map<String, NetWorthAllocation.NetWorthAllocationBuilder> categoryMap = new HashMap<>();

        // Closed accounts retain value; use the same ownership boundary as NetWorthService.
        List<Account> accounts = accountRepository.findByUserId(userId);
        java.util.Set<Long> excludedAccounts =
                org.openfinance.util.AccountValuation.excludedAccountIds(
                        accounts, ReportingClock.today());
        Set<Long> lockedAccounts = new HashSet<>();
        for (Account account : accounts) {
            if (excludedAccounts.contains(account.getId())) continue;
            if (account.getType() == AccountType.LOCKED_SAVINGS)
                lockedAccounts.add(account.getId());
            String category = categorizeAccount(account.getType());
            boolean liability = account.getBalance().signum() < 0;
            String key = category + (liability ? ":liability" : "");
            NetWorthAllocation.NetWorthAllocationBuilder builder =
                    categoryMap.computeIfAbsent(
                            key,
                            ignored ->
                                    NetWorthAllocation.builder()
                                            .category(category)
                                            .value(BigDecimal.ZERO)
                                            .itemCount(0)
                                            .isLiability(liability)
                                            .currency(baseCurrency));
            BigDecimal value =
                    convertToBase(account.getBalance(), account.getCurrency(), baseCurrency);
            builder.value(builder.build().getValue().add(value));
            builder.itemCount(builder.build().getItemCount() + 1);
        }

        // Process assets
        List<Asset> assets = assetRepository.findCurrentHoldingsByUserId(userId);
        for (Asset asset : assets) {
            if (excludedAccounts.contains(asset.getAccountId())) continue;
            if (asset.getAcquisitionType() == org.openfinance.entity.AcquisitionType.PLANNED)
                continue;
            if (asset.getPurchaseDate() != null
                    && asset.getPurchaseDate().isAfter(ReportingClock.today())) continue;
            String category =
                    lockedAccounts.contains(asset.getAccountId())
                                    && asset.getType().isFinancialHolding()
                            ? categorizeAccount(AccountType.LOCKED_SAVINGS)
                            : categorizeAsset(asset.getType());
            categoryMap.computeIfAbsent(
                    category,
                    k ->
                            NetWorthAllocation.builder()
                                    .category(k)
                                    .value(BigDecimal.ZERO)
                                    .itemCount(0)
                                    .isLiability(false)
                                    .currency(baseCurrency));

            NetWorthAllocation.NetWorthAllocationBuilder builder = categoryMap.get(category);
            BigDecimal currentValue = categoryMap.get(category).build().getValue();
            BigDecimal convertedAssetValue =
                    convertToBase(asset.getTotalValue(), asset.getCurrency(), baseCurrency);
            builder.value(currentValue.add(convertedAssetValue));
            builder.itemCount(categoryMap.get(category).build().getItemCount() + 1);
        }

        // Process liabilities (as negative values)
        List<Liability> liabilities = liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId);
        for (Liability liability : liabilities) {
            if (liability.getRepresentedByAccountId() != null) continue;
            String category = categorizeLiability(liability.getType());
            categoryMap.computeIfAbsent(
                    category,
                    k ->
                            NetWorthAllocation.builder()
                                    .category(k)
                                    .value(BigDecimal.ZERO)
                                    .itemCount(0)
                                    .isLiability(true)
                                    .currency(baseCurrency));

            // The JPA converter has already decrypted this field.
            BigDecimal balance = new BigDecimal(liability.getCurrentBalance());

            NetWorthAllocation.NetWorthAllocationBuilder builder = categoryMap.get(category);
            BigDecimal currentValue = categoryMap.get(category).build().getValue();
            // Liabilities are negative, so we subtract the converted balance
            BigDecimal convertedLiabilityBalance =
                    convertToBase(balance, liability.getCurrency(), baseCurrency);
            builder.value(currentValue.subtract(convertedLiabilityBalance));
            builder.itemCount(categoryMap.get(category).build().getItemCount() + 1);
        }

        // Shares use the same absolute balances as treemap cell sizes, including debts.
        BigDecimal absoluteBalances =
                categoryMap.values().stream()
                        .map(b -> b.build().getValue())
                        .map(BigDecimal::abs)
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        // Build final list with percentages
        List<NetWorthAllocation> allocations =
                categoryMap.entrySet().stream()
                        .map(
                                entry -> {
                                    NetWorthAllocation allocation = entry.getValue().build();

                                    // Calculate percentage relative to all displayed balances
                                    BigDecimal percentage =
                                            absoluteBalances.compareTo(BigDecimal.ZERO) > 0
                                                    ? allocation
                                                            .getValue()
                                                            .abs()
                                                            .divide(
                                                                    absoluteBalances,
                                                                    4,
                                                                    RoundingMode.HALF_UP)
                                                            .multiply(BigDecimal.valueOf(100))
                                                            .setScale(2, RoundingMode.HALF_UP)
                                                    : BigDecimal.ZERO;

                                    return NetWorthAllocation.builder()
                                            .category(allocation.getCategory())
                                            .value(allocation.getValue())
                                            .percentage(percentage)
                                            .itemCount(allocation.getItemCount())
                                            .isLiability(allocation.getIsLiability())
                                            .currency(baseCurrency)
                                            .build();
                                })
                        .filter(
                                a ->
                                        a.getValue().abs().compareTo(BigDecimal.ZERO)
                                                > 0) // Exclude zero
                        // balances
                        .sorted(
                                (a, b) ->
                                        b.getValue()
                                                .abs()
                                                .compareTo(a.getValue().abs())) // Sort by absolute
                        // value
                        .collect(Collectors.toList());

        log.info(
                "Net worth allocation for user {}: {} categories, absolute balances {}",
                userId,
                allocations.size(),
                absoluteBalances);

        return allocations;
    }

    /** Categorize account type into allocation category */
    private String categorizeAccount(AccountType type) {
        switch (type) {
            case CHECKING:
            case SAVINGS:
            case CASH:
                return "Cash & Savings";
            case LOCKED_SAVINGS:
                return type.getDisplayName();
            case INVESTMENT:
                return "Investments";
            case CREDIT_CARD:
                return "Credit Cards";
            case OTHER:
            default:
                return "Other Assets";
        }
    }

    /** Categorize asset type into allocation category */
    private String categorizeAsset(AssetType type) {
        switch (type) {
            case STOCK:
            case ETF:
            case MUTUAL_FUND:
            case BOND:
            case CRYPTO:
                return "Investments";
            case REAL_ESTATE:
                return "Real Estate";
            case VEHICLE:
                return "Vehicles";
            case JEWELRY:
            case COLLECTIBLE:
            case ELECTRONICS:
            case FURNITURE:
                return "Personal Assets";
            case COMMODITY:
            case OTHER:
            default:
                return "Other Assets";
        }
    }

    /** Categorize liability type into allocation category */
    private String categorizeLiability(LiabilityType type) {
        switch (type) {
            case MORTGAGE:
                return "Mortgages";
            case LOAN:
            case PERSONAL_LOAN:
            case STUDENT_LOAN:
            case AUTO_LOAN:
                return "Loans";
            case CREDIT_CARD:
                return "Credit Cards";
            case OTHER:
            default:
                return "Other Liabilities";
        }
    }

    /** Aggregates allocations, using the parent currency and effective date for every split. */
    @Transactional(readOnly = true)
    public Map<String, BigDecimal> getSpendingByCategory(
            Long userId, LocalDate start, LocalDate end, Long accountId) {
        List<Transaction> expenses =
                transactionRepository.findByUserIdAndDateBetween(userId, start, end).stream()
                        .filter(
                                t ->
                                        accountId.equals(t.getAccountId())
                                                && t.getType() == TransactionType.EXPENSE)
                        .toList();
        return categoryTotals(userId, expenses);
    }

    private Map<String, BigDecimal> categoryTotals(Long userId, List<Transaction> transactions) {
        String base =
                defaultCurrencyProvider.resolve(
                        userRepository
                                .findById(userId)
                                .orElseThrow(
                                        () ->
                                                new IllegalArgumentException(
                                                        "User not found: " + userId))
                                .getBaseCurrency());
        List<Transaction> eligible =
                transactions.stream()
                        .filter(
                                t ->
                                        !Boolean.TRUE.equals(t.getIsDeleted())
                                                && t.isCashMovement()
                                                && t.getTransferId() == null)
                        .toList();
        Map<Long, List<org.openfinance.entity.TransactionSplit>> splits = new HashMap<>();
        List<Long> ids = eligible.stream().map(Transaction::getId).toList();
        for (int offset = 0; offset < ids.size(); offset += 500) {
            for (org.openfinance.entity.TransactionSplit split :
                    transactionSplitRepository.findByTransactionIdIn(
                            ids.subList(offset, Math.min(ids.size(), offset + 500)))) {
                splits.computeIfAbsent(split.getTransactionId(), ignored -> new ArrayList<>())
                        .add(split);
            }
        }
        Map<String, BigDecimal> totals = new HashMap<>();
        for (Transaction transaction : eligible) {
            List<org.openfinance.entity.TransactionSplit> allocations =
                    splits.getOrDefault(transaction.getId(), List.of());
            if (allocations.isEmpty()) {
                totals.merge(
                        categoryKey(transaction.getCategoryId()),
                        convertToBase(
                                transaction.getAmount(),
                                transaction.getCurrency(),
                                base,
                                transaction.getDate()),
                        BigDecimal::add);
            } else {
                // Allocate the rounded parent total proportionally; assign the residual to the
                // final split so category totals always reconcile with the cash-flow total.
                BigDecimal parent =
                        convertToBase(
                                transaction.getAmount(),
                                transaction.getCurrency(),
                                base,
                                transaction.getDate());
                BigDecimal remaining = parent;
                for (int i = 0; i < allocations.size(); i++) {
                    org.openfinance.entity.TransactionSplit split = allocations.get(i);
                    BigDecimal converted =
                            i == allocations.size() - 1
                                    ? remaining
                                    : parent.multiply(split.getAmount())
                                            .divide(
                                                    transaction.getAmount(),
                                                    Math.max(parent.scale(), 18),
                                                    RoundingMode.HALF_UP);
                    remaining = remaining.subtract(converted);
                    totals.merge(categoryKey(split.getCategoryId()), converted, BigDecimal::add);
                }
            }
        }
        return totals;
    }

    private String categoryKey(Long categoryId) {
        return categoryId == null ? "Uncategorized" : "Category_" + categoryId;
    }

    /** Current holdings use today's rates; historical flows use their effective dates. */
    private BigDecimal convertToBase(BigDecimal amount, String fromCurrency, String baseCurrency) {
        return convertToBase(amount, fromCurrency, baseCurrency, null);
    }

    private BigDecimal convertToBase(
            BigDecimal amount, String fromCurrency, String baseCurrency, LocalDate date) {
        if (amount != null && amount.signum() == 0) return BigDecimal.ZERO;
        if (fromCurrency != null && fromCurrency.equalsIgnoreCase(baseCurrency)) return amount;
        try {
            return date == null
                    ? exchangeRateService.convert(amount, fromCurrency, baseCurrency)
                    : exchangeRateService.convert(amount, fromCurrency, baseCurrency, date);
        } catch (Exception exception) {
            throw new ExchangeRateUnavailableException(fromCurrency, baseCurrency, exception);
        }
    }

    /**
     * Get the estimated interest summary across all interest-bearing accounts.
     *
     * <p>Fetches all active accounts with interest calculation enabled, computes the earned
     * interest and projected interest, and aggregates them.
     *
     * @param userId the ID of the user
     * @param period the period literal (e.g., "1M", "1Y", "30")
     * @param encryptionKey the user's AES-256 key for decrypting account names
     * @return EstimatedInterestSummary containing account list and totals
     */
    public EstimatedInterestSummary getEstimatedInterestSummary(Long userId, String period) {
        return getEstimatedInterestSummary(userId, period, null, null);
    }

    public EstimatedInterestSummary getEstimatedInterestSummary(
            Long userId, String period, LocalDate startDate, LocalDate endDate) {
        if ((startDate == null) != (endDate == null)
                || (startDate != null && startDate.isAfter(endDate))) {
            throw new IllegalArgumentException("A valid interest date range is required");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug(
                "Calculating estimated interest summary for user {} and period {}", userId, period);

        User user =
                userRepository
                        .findById(userId)
                        .orElseThrow(
                                () ->
                                        new IllegalArgumentException(
                                                "User not found with ID: " + userId));
        String baseCurrency = defaultCurrencyProvider.resolve(user.getBaseCurrency());

        List<Account> accounts = accountRepository.findByUserIdAndIsActive(userId, true);
        List<AccountInterest> accountInterests = new java.util.ArrayList<>();

        BigDecimal totalEarned = BigDecimal.ZERO;
        BigDecimal totalProjected = BigDecimal.ZERO;

        for (Account account : accounts) {
            if (Boolean.TRUE.equals(account.getIsInterestEnabled())) {
                // Name already decrypted by JPA converter
                String accountName = account.getName();

                BigDecimal earned =
                        startDate == null
                                ? interestCalculatorService.calculateHistoricalAccumulated(
                                        account.getId(), userId, period)
                                : interestCalculatorService.calculateHistoricalAccumulated(
                                        account.getId(), userId, startDate, endDate);
                BigDecimal projected =
                        interestCalculatorService
                                .calculateYear(
                                        account.getId(), userId, ReportingClock.today().getYear())
                                .calendarYearEstimate();

                // Interest is computed in the account's own currency; convert to base for
                // totals.
                earned = convertToBase(earned, account.getCurrency(), baseCurrency);
                projected = convertToBase(projected, account.getCurrency(), baseCurrency);

                accountInterests.add(
                        new AccountInterest(
                                account.getId(),
                                accountName,
                                earned,
                                projected,
                                AccountInterest.SourceType.ACCOUNT));
                totalEarned = totalEarned.add(earned);
                totalProjected = totalProjected.add(projected);
            }
        }

        // Also include liabilities with interest rates to show interest cost burden
        List<Liability> liabilities = liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId);
        for (Liability liability : liabilities) {
            if (liability.getInterestRate() == null || liability.getInterestRate().isBlank()) {
                continue;
            }
            try {
                BigDecimal interestRate = new BigDecimal(liability.getInterestRate());
                if (interestRate.compareTo(BigDecimal.ZERO) <= 0) {
                    continue;
                }
                Account representedAccount =
                        liability.getRepresentedByAccountId() == null
                                ? null
                                : accountRepository
                                        .findByIdAndUserId(
                                                liability.getRepresentedByAccountId(), userId)
                                        .orElseThrow(
                                                () ->
                                                        new IllegalStateException(
                                                                "Represented account not found"));
                String debtCurrency =
                        representedAccount == null
                                ? liability.getCurrency()
                                : representedAccount.getCurrency();
                LiabilityInterest interest =
                        liabilityInterest(
                                liability,
                                period,
                                startDate,
                                endDate,
                                interestRate,
                                baseCurrency,
                                debtCurrency);
                BigDecimal periodInterest = interest.earned().negate();
                BigDecimal projectedInterest = interest.projected().negate();

                // Name already decrypted by JPA converter
                String liabilityName = liability.getName();

                accountInterests.add(
                        new AccountInterest(
                                liability.getId(),
                                liabilityName,
                                periodInterest,
                                projectedInterest,
                                AccountInterest.SourceType.LIABILITY));
                totalEarned = totalEarned.add(periodInterest);
                totalProjected = totalProjected.add(projectedInterest);
            } catch (NumberFormatException e) {
                log.warn(
                        "Failed to process interest for liability id={}: {}",
                        liability.getId(),
                        e.getMessage());
            }
        }

        // Sort by highest absolute interest earned/paid
        accountInterests.sort(
                (a, b) -> b.getInterestEarned().abs().compareTo(a.getInterestEarned().abs()));

        return EstimatedInterestSummary.builder()
                .accounts(accountInterests)
                .totalEarned(totalEarned)
                .totalProjected(totalProjected)
                .currency(baseCurrency)
                .build();
    }

    /**
     * Computes yearly balance variations for the user's accounts, institutions, and total net
     * worth. Year range is determined from the user's earliest transaction date to the latest
     * transaction date (or current year).
     *
     * @param userId the user ID
     * @param encryptionKey the AES-256 encryption key for decrypting account names
     * @return response containing yearly balance data for net worth, accounts, and institutions
     */
    @Transactional(propagation = Propagation.NOT_SUPPORTED)
    public YearlyBalanceResponse getYearlyBalanceVariations(Long userId) {
        LocalDate today = ReportingClock.today();
        String currency = getUserCurrency(userId);
        List<Account> accounts = accountRepository.findAllForHistoryWithInstitution(userId);
        List<LocalDate> dates = new ArrayList<>();
        accounts.forEach(a -> dates.add(a.getOpeningDate()));
        transactionRepository.findByUserId(userId).stream()
                .filter(t -> !Boolean.TRUE.equals(t.getIsDeleted()))
                .forEach(t -> dates.add(t.getDate()));
        assetRepository.findByUserId(userId).stream()
                .filter(
                        a ->
                                a.getAcquisitionType()
                                        != org.openfinance.entity.AcquisitionType.PLANNED)
                .forEach(a -> dates.add(a.getPurchaseDate()));
        liabilityRepository
                .findByUserIdOrderByCreatedAtDesc(userId)
                .forEach(l -> dates.add(l.getStartDate()));
        List<Integer> years =
                dates.stream()
                        .filter(java.util.Objects::nonNull)
                        .filter(d -> !d.isAfter(today))
                        .min(LocalDate::compareTo)
                        .map(
                                first ->
                                        java.util.stream.IntStream.rangeClosed(
                                                        first.getYear(), today.getYear())
                                                .boxed()
                                                .toList())
                        .orElse(List.of());
        Map<Integer, BigDecimal> worth = new HashMap<>();
        Map<Integer, Map<Long, BigDecimal>> balances = new HashMap<>();
        for (int year : years) {
            LocalDate date = year == today.getYear() ? today : LocalDate.of(year, 12, 31);
            if (date.equals(today)) netWorthService.saveNetWorthSnapshot(userId, date, currency);
            netWorthService.backfillNetWorthHistory(userId, date, date, currency);
            BigDecimal amount =
                    netWorthService.getNetWorthHistory(userId, date, date).stream()
                            .findFirst()
                            .map(
                                    n ->
                                            netWorthService
                                                    .inReportingCurrency(n, currency)
                                                    .getNetWorth())
                            .orElse(BigDecimal.ZERO);
            worth.put(year, amount);
            balances.put(year, netWorthService.getAccountBalancesAt(userId, date, currency));
        }
        List<YearlyBalanceResponse.YearlyBalanceEntry> accountEntries =
                accounts.stream()
                        .map(
                                a ->
                                        yearlyEntry(
                                                a.getId(),
                                                a.getName(),
                                                years,
                                                year ->
                                                        balances.get(year)
                                                                .getOrDefault(
                                                                        a.getId(),
                                                                        BigDecimal.ZERO)))
                        .toList();
        Map<Long, List<Account>> institutions =
                accounts.stream()
                        .collect(
                                Collectors.groupingBy(
                                        a ->
                                                a.getInstitution() == null
                                                        ? Long.valueOf(-1L)
                                                        : a.getInstitution().getId()));
        List<YearlyBalanceResponse.YearlyBalanceEntry> institutionEntries =
                institutions.entrySet().stream()
                        .sorted(Map.Entry.comparingByKey())
                        .map(
                                e ->
                                        yearlyEntry(
                                                e.getKey(),
                                                e.getKey() == -1L
                                                        ? "Other"
                                                        : e.getValue()
                                                                .get(0)
                                                                .getInstitution()
                                                                .getName(),
                                                years,
                                                year ->
                                                        e.getValue().stream()
                                                                .map(
                                                                        a ->
                                                                                balances.get(year)
                                                                                        .getOrDefault(
                                                                                                a
                                                                                                        .getId(),
                                                                                                BigDecimal
                                                                                                        .ZERO))
                                                                .reduce(
                                                                        BigDecimal.ZERO,
                                                                        BigDecimal::add)))
                        .toList();
        return YearlyBalanceResponse.builder()
                .years(years)
                .currency(currency)
                .netWorth(yearlyPoints(years, worth::get))
                .accounts(accountEntries)
                .institutions(institutionEntries)
                .build();
    }

    private YearlyBalanceResponse.YearlyBalanceEntry yearlyEntry(
            Long id,
            String name,
            List<Integer> years,
            java.util.function.IntFunction<BigDecimal> amount) {
        return YearlyBalanceResponse.YearlyBalanceEntry.builder()
                .id(id)
                .name(name)
                .data(yearlyPoints(years, amount))
                .build();
    }

    private List<YearlyBalanceResponse.YearlyDataPoint> yearlyPoints(
            List<Integer> years, java.util.function.IntFunction<BigDecimal> amountAt) {
        List<YearlyBalanceResponse.YearlyDataPoint> points = new ArrayList<>();
        BigDecimal previous = null;
        for (int year : years) {
            BigDecimal amount = amountAt.apply(year);
            BigDecimal variation =
                    previous == null || previous.signum() == 0
                            ? null
                            : amount.subtract(previous)
                                    .multiply(BigDecimal.valueOf(100))
                                    .divide(previous.abs(), 2, RoundingMode.HALF_UP);
            points.add(
                    YearlyBalanceResponse.YearlyDataPoint.builder()
                            .year(year)
                            .amount(amount)
                            .variationPercentage(variation)
                            .build());
            previous = amount;
        }
        return points;
    }

    private String getUserCurrency(Long userId) {
        return defaultCurrencyProvider.resolveForUser(userId);
    }

    /** Selected-period accrual and current calendar-year projection share one principal history. */
    private LiabilityInterest liabilityInterest(
            Liability liability,
            String period,
            LocalDate selectedStart,
            LocalDate selectedEnd,
            BigDecimal annualPercentage,
            String baseCurrency,
            String debtCurrency) {
        LocalDate today = ReportingClock.today();
        LocalDate earnedEnd =
                selectedEnd == null || selectedEnd.isAfter(today) ? today : selectedEnd;
        LocalDate earnedStart =
                selectedStart == null
                        ? org.openfinance.util.HistoricalPeriod.startDate(
                                period == null ? "1M" : period, earnedEnd, liability.getStartDate())
                        : selectedStart;
        LocalDate yearStart = today.withDayOfYear(1);
        LocalDate yearEnd = today.withMonth(12).withDayOfMonth(31);
        LocalDate historyStart = earnedStart.isBefore(yearStart) ? earnedStart : yearStart;
        if (liability.getStartDate() != null && liability.getStartDate().isAfter(historyStart)) {
            historyStart = liability.getStartDate();
        }
        BigDecimal earnedBalanceDays = BigDecimal.ZERO;
        BigDecimal projectedBalanceDays = BigDecimal.ZERO;
        for (org.openfinance.dto.BalanceHistoryPoint point :
                liabilityPrincipalHistory(liability, historyStart, yearEnd)) {
            boolean earned =
                    !point.date().isBefore(earnedStart) && !point.date().isAfter(earnedEnd);
            boolean projected = !point.date().isBefore(yearStart);
            if (point.balance().signum() <= 0 || (!earned && !projected)) continue;
            // Past accrual retains dated FX; the rest of this year uses today's available quote.
            BigDecimal balance =
                    convertToBase(
                            point.balance(),
                            debtCurrency,
                            baseCurrency,
                            point.date().isAfter(today) ? today : point.date());
            if (earned) earnedBalanceDays = earnedBalanceDays.add(balance);
            if (projected) projectedBalanceDays = projectedBalanceDays.add(balance);
        }
        return new LiabilityInterest(
                interestForBalanceDays(earnedBalanceDays, annualPercentage),
                interestForBalanceDays(projectedBalanceDays, annualPercentage));
    }

    private List<org.openfinance.dto.BalanceHistoryPoint> liabilityPrincipalHistory(
            Liability liability, LocalDate start, LocalDate end) {
        if (start.isAfter(end)) return List.of();
        if (liability.getRepresentedByAccountId() == null) {
            return netWorthService.getStandaloneLiabilityBalanceHistory(liability, start, end);
        }
        return interestCalculatorService
                .getDailyCashBalances(
                        liability.getRepresentedByAccountId(), liability.getUserId(), start, end)
                .entrySet()
                .stream()
                .map(
                        entry ->
                                new org.openfinance.dto.BalanceHistoryPoint(
                                        entry.getKey(),
                                        entry.getValue().negate().max(BigDecimal.ZERO)))
                .toList();
    }

    private BigDecimal interestForBalanceDays(BigDecimal balanceDays, BigDecimal annualPercentage) {
        return balanceDays
                .multiply(annualPercentage)
                .divide(
                        DAYS_PER_YEAR.multiply(BigDecimal.valueOf(100)),
                        org.openfinance.entity.InterestDayCountBasis.CALCULATION_SCALE,
                        RoundingMode.HALF_UP);
    }

    private record LiabilityInterest(BigDecimal earned, BigDecimal projected) {}
}
