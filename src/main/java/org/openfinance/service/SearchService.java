package org.openfinance.service;

import java.math.BigDecimal;
import java.time.LocalDateTime;
import java.time.format.DateTimeFormatter;
import java.time.format.DateTimeFormatterBuilder;
import java.time.temporal.ChronoField;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.EnumSet;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.concurrent.CompletableFuture;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import javax.crypto.SecretKey;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.AdvancedSearchRequest;
import org.openfinance.dto.AmountCurrencyMode;
import org.openfinance.dto.GlobalSearchResponse;
import org.openfinance.dto.SearchResultDto;
import org.openfinance.dto.SearchResultDto.SearchResultType;
import org.openfinance.dto.TransactionSplitResponse;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.Budget;
import org.openfinance.entity.Category;
import org.openfinance.entity.Liability;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.RecurringTransaction;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.BudgetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.RecurringTransactionRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.util.AmountComparison;
import org.openfinance.util.RegexSearchUtil;
import org.springframework.stereotype.Service;

/**
 * Service for global search functionality across all financial entities.
 *
 * <p>This service provides unified search across:
 *
 * <ul>
 *   <li>Transactions - searching descriptions, notes, tags, payees and split text
 *   <li>Accounts - searching by name
 *   <li>Assets - searching by name and ticker symbol
 *   <li>Real Estate - searching by name and address
 *   <li>Liabilities - searching by name
 * </ul>
 *
 * <p>Searches are scoped to the authenticated user. Keyword matching runs on decrypted fields in
 * memory and uses the user's token index for additional partial transaction matches.
 *
 * <p>Task: TASK-12.4.2
 *
 * <p>Requirement: REQ-2.3.5 - Global search functionality
 *
 * @see org.openfinance.dto.GlobalSearchResponse
 * @see org.openfinance.dto.SearchResultDto
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class SearchService {

    private final TransactionRepository transactionRepository;
    private final TransactionSplitService transactionSplitService;
    private final AccountRepository accountRepository;
    private final AccountService accountService;
    private final AssetRepository assetRepository;
    private final RealEstateRepository realEstateRepository;
    private final LiabilityRepository liabilityRepository;
    private final BudgetRepository budgetRepository;
    private final RecurringTransactionRepository recurringTransactionRepository;
    private final CategoryRepository categoryRepository;
    private final SearchTokenService searchTokenService;
    private final CurrencyConversionHelper currencyConversionHelper;
    private final SearchResultCurrencyEnricher searchResultCurrencyEnricher;

    private static final int DEFAULT_LIMIT = 50;
    private static final int MAX_LIMIT = 100;

    /** One per request. Parallel readers can fail independently, including on a single record. */
    private static final class SearchFailures {
        private final Set<SearchResultType> incomplete = EnumSet.noneOf(SearchResultType.class);

        synchronized void record(SearchResultType type, Exception error) {
            if (incomplete.add(type)) {
                log.warn(
                        "Incomplete search results for {} ({})",
                        type,
                        error.getClass().getSimpleName());
            }
        }

        synchronized List<SearchResultType> types() {
            return List.copyOf(incomplete);
        }
    }

    /**
     * Performs a global search across all financial entities.
     *
     * <p>Match the user's full keyword across entity types before filling any remaining places with
     * partial transaction matches from the token index.
     *
     * @param userId User ID performing the search
     * @param query Literal keyword or regular expression
     * @param limit Maximum number of results to return (default 50, max 100)
     * @param regex when true, treat {@code query} as a case-insensitive regular expression
     * @return GlobalSearchResponse containing grouped search results with metadata
     * @throws IllegalArgumentException if query is empty or limit is invalid
     */
    public GlobalSearchResponse globalSearch(
            Long userId, String query, Integer limit, boolean regex) {
        long startTime = System.currentTimeMillis();

        // Validate input
        if (query == null || query.trim().isEmpty()) {
            throw new IllegalArgumentException("Search query cannot be empty");
        }

        // Apply limits
        int effectiveLimit =
                (limit != null && limit > 0 && limit <= MAX_LIMIT) ? limit : DEFAULT_LIMIT;
        // Look ahead one match so an exactly full page does not imply more results.
        int fetchLimit = effectiveLimit + 1;

        SearchFailures failures = new SearchFailures();

        // Capture encryption key from the request thread so async tasks can use it
        SecretKey encKey = org.openfinance.security.EncryptionContext.getKey();
        java.time.Clock calendar = org.openfinance.util.ReportingClock.current();

        // Search across all entity types in parallel
        CompletableFuture<TransactionMatches> transactionsFuture =
                CompletableFuture.supplyAsync(
                        () ->
                                withEncryptionKey(
                                        calendar,
                                        encKey,
                                        () ->
                                                searchTransactions(
                                                        userId,
                                                        query,
                                                        fetchLimit,
                                                        regex,
                                                        failures)));
        CompletableFuture<List<SearchResultDto>> accountsFuture =
                CompletableFuture.supplyAsync(
                        () ->
                                withEncryptionKey(
                                        calendar,
                                        encKey,
                                        () ->
                                                searchAccounts(
                                                        userId,
                                                        query,
                                                        fetchLimit,
                                                        regex,
                                                        failures)));
        CompletableFuture<List<SearchResultDto>> assetsFuture =
                CompletableFuture.supplyAsync(
                        () ->
                                withEncryptionKey(
                                        calendar,
                                        encKey,
                                        () ->
                                                searchAssets(
                                                        userId,
                                                        query,
                                                        fetchLimit,
                                                        regex,
                                                        failures)));
        CompletableFuture<List<SearchResultDto>> realEstateFuture =
                CompletableFuture.supplyAsync(
                        () ->
                                withEncryptionKey(
                                        calendar,
                                        encKey,
                                        () ->
                                                searchRealEstate(
                                                        userId,
                                                        query,
                                                        fetchLimit,
                                                        regex,
                                                        failures)));
        CompletableFuture<List<SearchResultDto>> liabilitiesFuture =
                CompletableFuture.supplyAsync(
                        () ->
                                withEncryptionKey(
                                        calendar,
                                        encKey,
                                        () ->
                                                searchLiabilities(
                                                        userId,
                                                        query,
                                                        fetchLimit,
                                                        regex,
                                                        failures)));
        CompletableFuture<List<SearchResultDto>> budgetsFuture =
                CompletableFuture.supplyAsync(
                        () ->
                                withEncryptionKey(
                                        calendar,
                                        encKey,
                                        () ->
                                                searchBudgets(
                                                        userId,
                                                        query,
                                                        fetchLimit,
                                                        regex,
                                                        failures)));
        CompletableFuture<List<SearchResultDto>> recurringFuture =
                CompletableFuture.supplyAsync(
                        () ->
                                withEncryptionKey(
                                        calendar,
                                        encKey,
                                        () ->
                                                searchRecurringTransactions(
                                                        userId,
                                                        query,
                                                        fetchLimit,
                                                        regex,
                                                        failures)));
        CompletableFuture<List<SearchResultDto>> categoriesFuture =
                CompletableFuture.supplyAsync(
                        () ->
                                withEncryptionKey(
                                        calendar,
                                        encKey,
                                        () ->
                                                searchCategories(
                                                        userId,
                                                        query,
                                                        fetchLimit,
                                                        regex,
                                                        failures)));

        // Wait for all to complete
        CompletableFuture.allOf(
                        transactionsFuture,
                        accountsFuture,
                        assetsFuture,
                        realEstateFuture,
                        liabilitiesFuture,
                        budgetsFuture,
                        recurringFuture,
                        categoriesFuture)
                .join();

        // Combine results
        List<SearchResultDto> allResults = new ArrayList<>();
        TransactionMatches transactions = transactionsFuture.join();
        allResults.addAll(transactions.direct());
        allResults.addAll(accountsFuture.join());
        allResults.addAll(assetsFuture.join());
        allResults.addAll(realEstateFuture.join());
        allResults.addAll(liabilitiesFuture.join());
        allResults.addAll(budgetsFuture.join());
        allResults.addAll(recurringFuture.join());
        allResults.addAll(categoriesFuture.join());
        allResults.addAll(transactions.partial());

        boolean hasMore = allResults.size() > effectiveLimit;
        if (hasMore) {
            allResults = allResults.stream().limit(effectiveLimit).collect(Collectors.toList());
        }

        searchResultCurrencyEnricher.populate(allResults, userId);

        // Group results by type
        Map<String, List<SearchResultDto>> resultsByType =
                allResults.stream()
                        .collect(Collectors.groupingBy(result -> result.getResultType().name()));

        // Count results per type
        Map<String, Integer> countsPerType =
                resultsByType.entrySet().stream()
                        .collect(
                                Collectors.toMap(
                                        Map.Entry::getKey, entry -> entry.getValue().size()));

        long executionTime = System.currentTimeMillis() - startTime;

        log.info(
                "Global search completed for user {} in {}ms. Found {} results across {} types",
                userId,
                executionTime,
                allResults.size(),
                resultsByType.size());

        return GlobalSearchResponse.builder()
                .query(query)
                .totalResults(allResults.size())
                .resultsByType(resultsByType)
                .countsPerType(countsPerType)
                .executionTimeMs(executionTime)
                .hasMore(hasMore)
                .incompleteTypes(failures.types())
                .limit(effectiveLimit)
                .build();
    }

    /**
     * Performs an advanced search with filters across financial entities.
     *
     * <p>This method provides advanced filtering capabilities beyond basic keyword search:
     *
     * <ul>
     *   <li>Filter by entity types (transactions, accounts, assets, etc.)
     *   <li>Filter transactions by account, category, date range, amount range, tags,
     *       reconciliation status, and type
     *   <li>Filter assets by account
     *   <li>All results limited by the specified limit
     * </ul>
     *
     * <p>If no advanced filters are specified, behaves identically to globalSearch.
     *
     * @param userId User ID performing the search
     * @param request Advanced search request with query and filters
     * @param encryptionKey User's encryption key for decrypting sensitive fields
     * @return GlobalSearchResponse containing filtered search results
     * @throws IllegalArgumentException if request or query is invalid
     */
    public GlobalSearchResponse advancedSearch(Long userId, AdvancedSearchRequest request) {
        long startTime = System.currentTimeMillis();

        // Validate input
        if (request == null || request.getQuery() == null || request.getQuery().trim().isEmpty()) {
            throw new IllegalArgumentException("Search query cannot be empty");
        }

        // Apply limits
        int effectiveLimit =
                (request.getLimit() != null
                                && request.getLimit() > 0
                                && request.getLimit() <= MAX_LIMIT)
                        ? request.getLimit()
                        : DEFAULT_LIMIT;
        int fetchLimit = effectiveLimit + 1;

        SearchFailures failures = new SearchFailures();

        // Determine which entity types to search
        List<SearchResultType> entityTypesToSearch =
                request.getEntityTypes() != null && !request.getEntityTypes().isEmpty()
                        ? request.getEntityTypes()
                        : Arrays.asList(SearchResultType.values());

        // Search across specified entity types
        List<SearchResultDto> allResults = new ArrayList<>();
        boolean regex = request.isRegex();

        // Search transactions with filters
        if (entityTypesToSearch.contains(SearchResultType.TRANSACTION)) {
            List<SearchResultDto> transactionResults =
                    searchTransactionsWithFilters(userId, request, fetchLimit, failures);
            allResults.addAll(transactionResults);
        }

        // Search accounts with filters
        if (entityTypesToSearch.contains(SearchResultType.ACCOUNT)) {
            List<SearchResultDto> accountResults =
                    searchAccountsWithFilters(userId, request, fetchLimit, failures);
            allResults.addAll(accountResults);
        }

        // Search assets with filters
        if (entityTypesToSearch.contains(SearchResultType.ASSET)) {
            List<SearchResultDto> assetResults =
                    searchAssetsWithFilters(userId, request, fetchLimit, failures);
            allResults.addAll(assetResults);
        }

        // Search real estate, applying amount filters before result limits
        if (entityTypesToSearch.contains(SearchResultType.REAL_ESTATE)) {
            List<SearchResultDto> realEstateResults =
                    filterAmounts(
                            userId,
                            request,
                            searchRealEstate(
                                    userId,
                                    request.getQuery(),
                                    request.hasAmountFilter() ? Integer.MAX_VALUE : fetchLimit,
                                    regex,
                                    failures),
                            fetchLimit);
            allResults.addAll(realEstateResults);
        }

        // Search liabilities, applying amount filters before result limits
        if (entityTypesToSearch.contains(SearchResultType.LIABILITY)) {
            List<SearchResultDto> liabilityResults =
                    filterAmounts(
                            userId,
                            request,
                            searchLiabilities(
                                    userId,
                                    request.getQuery(),
                                    request.hasAmountFilter() ? Integer.MAX_VALUE : fetchLimit,
                                    regex,
                                    failures),
                            fetchLimit);
            allResults.addAll(liabilityResults);
        }

        // Search budgets
        if (entityTypesToSearch.contains(SearchResultType.BUDGET)) {
            List<SearchResultDto> budgetResults =
                    filterAmounts(
                            userId,
                            request,
                            searchBudgets(
                                    userId,
                                    request.getQuery(),
                                    request.hasAmountFilter() ? Integer.MAX_VALUE : fetchLimit,
                                    regex,
                                    failures),
                            fetchLimit);
            allResults.addAll(budgetResults);
        }

        // Search recurring transactions
        if (entityTypesToSearch.contains(SearchResultType.RECURRING_TRANSACTION)) {
            List<SearchResultDto> recurringResults =
                    filterAmounts(
                            userId,
                            request,
                            searchRecurringTransactions(
                                    userId,
                                    request.getQuery(),
                                    request.hasAmountFilter() ? Integer.MAX_VALUE : fetchLimit,
                                    regex,
                                    failures),
                            fetchLimit);
            allResults.addAll(recurringResults);
        }

        // Search categories
        if (entityTypesToSearch.contains(SearchResultType.CATEGORY)) {
            List<SearchResultDto> categoryResults =
                    request.hasAmountFilter()
                            ? List.of()
                            : searchCategories(
                                    userId, request.getQuery(), fetchLimit, regex, failures);
            allResults.addAll(categoryResults);
        }

        // Limit total results
        boolean hasMore = allResults.size() > effectiveLimit;
        if (hasMore) {
            allResults = allResults.stream().limit(effectiveLimit).collect(Collectors.toList());
        }

        searchResultCurrencyEnricher.populate(allResults, userId);

        // Group results by type
        Map<String, List<SearchResultDto>> resultsByType =
                allResults.stream()
                        .collect(Collectors.groupingBy(result -> result.getResultType().name()));

        // Count results per type
        Map<String, Integer> countsPerType =
                resultsByType.entrySet().stream()
                        .collect(Collectors.toMap(Map.Entry::getKey, e -> e.getValue().size()));

        long executionTime = System.currentTimeMillis() - startTime;

        log.debug(
                "Advanced search completed in {}ms, found {} results",
                executionTime,
                allResults.size());

        return GlobalSearchResponse.builder()
                .query(request.getQuery())
                .totalResults(allResults.size())
                .resultsByType(resultsByType)
                .countsPerType(countsPerType)
                .executionTimeMs(executionTime)
                .hasMore(hasMore)
                .incompleteTypes(failures.types())
                .limit(effectiveLimit)
                .build();
    }

    /** Searches transactions with advanced filters applied. */
    private List<SearchResultDto> searchTransactionsWithFilters(
            Long userId, AdvancedSearchRequest request, int limit, SearchFailures failures) {
        try {
            // Encrypted fields prevent SQL-level FTS/LIKE search.
            // Fetch via JPA (which decrypts transparently) and filter in Java.
            List<Transaction> transactions =
                    transactionRepository.findByUserId(userId).stream()
                            .filter(t -> !Boolean.TRUE.equals(t.getIsDeleted()))
                            .toList();

            Predicate<String> keyword =
                    RegexSearchUtil.matcher(request.getQuery(), request.isRegex());
            Map<Long, List<TransactionSplitResponse>> splits =
                    transactionSplitService.getSplitsForTransactions(
                            transactions.stream().map(Transaction::getId).toList());

            return transactions.stream()
                    .filter(
                            t ->
                                    TransactionSearchText.matches(
                                            t, splits.getOrDefault(t.getId(), List.of()), keyword))
                    .filter(
                            t -> {
                                if (request.getAccountIds() != null
                                        && !request.getAccountIds().isEmpty()) {
                                    return request.getAccountIds().contains(t.getAccountId())
                                            || (t.getToAccountId() != null
                                                    && request.getAccountIds()
                                                            .contains(t.getToAccountId()));
                                }
                                return true;
                            })
                    .filter(
                            t -> {
                                if (request.getCategoryIds() != null
                                        && !request.getCategoryIds().isEmpty()) {
                                    List<TransactionSplitResponse> parts =
                                            splits.getOrDefault(t.getId(), List.of());
                                    if (!parts.isEmpty()) {
                                        return parts.stream()
                                                .anyMatch(
                                                        split ->
                                                                split.getCategoryId() != null
                                                                        && request.getCategoryIds()
                                                                                .contains(
                                                                                        split
                                                                                                .getCategoryId()));
                                    }
                                    return t.getCategoryId() != null
                                            && request.getCategoryIds().contains(t.getCategoryId());
                                }
                                return true;
                            })
                    .filter(
                            t -> {
                                if (request.getDateFrom() != null && t.getDate() != null) {
                                    return !t.getDate().isBefore(request.getDateFrom());
                                }
                                return true;
                            })
                    .filter(
                            t -> {
                                if (request.getDateTo() != null && t.getDate() != null) {
                                    return !t.getDate().isAfter(request.getDateTo());
                                }
                                return true;
                            })
                    .filter(
                            t ->
                                    TransactionSearchText.matchesTags(
                                            t,
                                            splits.getOrDefault(t.getId(), List.of()),
                                            request.getTags()))
                    .filter(
                            t -> {
                                if (request.getIsReconciled() != null) {
                                    return request.getIsReconciled().equals(t.getIsReconciled());
                                }
                                return true;
                            })
                    .filter(
                            t -> {
                                if (request.getTransactionType() != null) {
                                    return request.getTransactionType().equals(t.getType());
                                }
                                return true;
                            })
                    .filter(
                            TransactionAmountFilter.matching(
                                    transactions,
                                    splits,
                                    request.getMinAmount(),
                                    request.getMaxAmount(),
                                    request.getExactAmount(),
                                    request.getAmountCurrencyMode(),
                                    currencyConversionHelper))
                    .limit(limit)
                    .map(t -> buildTransactionSearchResult(t, request.getQuery(), failures))
                    .filter(Objects::nonNull)
                    .collect(Collectors.toList());

        } catch (Exception e) {
            failures.record(SearchResultType.TRANSACTION, e);
            return Collections.emptyList();
        }
    }

    private List<SearchResultDto> filterAmounts(
            Long userId, AdvancedSearchRequest request, List<SearchResultDto> results, int limit) {
        return results.stream()
                .filter(result -> matchesAmount(userId, request, result))
                .limit(limit)
                .toList();
    }

    private boolean matchesAmount(
            Long userId, AdvancedSearchRequest request, SearchResultDto result) {
        if (!request.hasAmountFilter()) return true;
        BigDecimal amount = result.getAmount();
        if (amount == null) return false;
        if (request.getAmountCurrencyMode() != AmountCurrencyMode.NATIVE) {
            CurrencyConversionHelper.ConversionResult conversion =
                    currencyConversionHelper.convert(
                            userId, result.getCurrency(), amount, false, null, "search result");
            amount =
                    AmountComparison.select(
                            amount,
                            result.getCurrency(),
                            conversion.amountInBaseCurrency(),
                            conversion.baseCurrency(),
                            conversion.converted(),
                            request.getAmountCurrencyMode());
        }
        if (amount != null && result.getResultType() == SearchResultType.RECURRING_TRANSACTION) {
            amount = amount.abs();
        }
        return AmountComparison.matches(
                amount, request.getMinAmount(), request.getMaxAmount(), request.getExactAmount());
    }

    /** Searches accounts with advanced filters applied. */
    private List<SearchResultDto> searchAccountsWithFilters(
            Long userId, AdvancedSearchRequest request, int limit, SearchFailures failures) {
        try {
            // Get all accounts and filter programmatically (since we need to decrypt first)
            List<Account> accounts = accountRepository.findByUserIdAndIsActive(userId, true);

            return accounts.stream()
                    .filter(
                            account -> {
                                // Apply account ID filter
                                if (request.getAccountIds() != null
                                        && !request.getAccountIds().isEmpty()) {
                                    if (!request.getAccountIds().contains(account.getId())) {
                                        return false;
                                    }
                                }

                                return matchesAccountText(
                                        account, request.getQuery(), request.isRegex());
                            })
                    .map(
                            account -> {
                                try {
                                    String name =
                                            account.getName() != null ? account.getName() : "";
                                    String description =
                                            account.getDescription() != null
                                                    ? account.getDescription()
                                                    : "";
                                    String snippet =
                                            createSnippet(
                                                    name, description, request.getQuery(), 150);

                                    return SearchResultDto.builder()
                                            .resultType(SearchResultType.ACCOUNT)
                                            .id(account.getId())
                                            .title(name)
                                            .subtitle(account.getType().name())
                                            .amount(accountSearchBalance(account, userId))
                                            .currency(account.getCurrency())
                                            .icon(getAccountTypeIcon(account.getType()))
                                            .color(getAccountTypeColor(account.getType()))
                                            .snippet(snippet)
                                            .createdAt(account.getCreatedAt())
                                            .updatedAt(account.getUpdatedAt())
                                            .build();
                                } catch (Exception e) {
                                    failures.record(SearchResultType.ACCOUNT, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .filter(result -> matchesAmount(userId, request, result))
                    .limit(limit)
                    .collect(Collectors.toList());

        } catch (Exception e) {
            failures.record(SearchResultType.ACCOUNT, e);
            return Collections.emptyList();
        }
    }

    /** Searches assets with advanced filters applied. */
    private List<SearchResultDto> searchAssetsWithFilters(
            Long userId, AdvancedSearchRequest request, int limit, SearchFailures failures) {
        try {
            // Get all assets and filter programmatically
            List<Asset> assets = assetRepository.findByUserId(userId);

            return assets.stream()
                    .filter(
                            asset -> {
                                // Apply account ID filter
                                if (request.getAccountIds() != null
                                        && !request.getAccountIds().isEmpty()) {
                                    if (asset.getAccountId() == null
                                            || !request.getAccountIds()
                                                    .contains(asset.getAccountId())) {
                                        return false;
                                    }
                                }

                                // Apply date filter (purchaseDate)
                                if (request.getDateFrom() != null
                                        && asset.getPurchaseDate() != null) {
                                    if (asset.getPurchaseDate().isBefore(request.getDateFrom())) {
                                        return false;
                                    }
                                }

                                if (request.getDateTo() != null
                                        && asset.getPurchaseDate() != null) {
                                    if (asset.getPurchaseDate().isAfter(request.getDateTo())) {
                                        return false;
                                    }
                                }

                                return matchesAssetText(
                                        asset, request.getQuery(), request.isRegex());
                            })
                    .map(
                            asset -> {
                                try {
                                    String name = asset.getName() != null ? asset.getName() : "";
                                    String symbol =
                                            asset.getSymbol() != null ? asset.getSymbol() : "";
                                    String snippet =
                                            createSnippet(name, symbol, request.getQuery(), 150);

                                    BigDecimal currentValue =
                                            asset.getCurrentPrice() != null
                                                            && asset.getQuantity() != null
                                                    ? asset.getTotalValue()
                                                    : BigDecimal.ZERO;

                                    return SearchResultDto.builder()
                                            .resultType(SearchResultType.ASSET)
                                            .id(asset.getId())
                                            .title(name)
                                            .subtitle(symbol + " - " + asset.getType().name())
                                            .amount(currentValue)
                                            .currency(asset.getCurrency())
                                            .date(asset.getPurchaseDate())
                                            .icon(getAssetTypeIcon(asset.getType()))
                                            .color("#8b5cf6")
                                            .snippet(snippet)
                                            .createdAt(asset.getCreatedAt())
                                            .updatedAt(asset.getUpdatedAt())
                                            .build();
                                } catch (Exception e) {
                                    failures.record(SearchResultType.ASSET, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .filter(result -> matchesAmount(userId, request, result))
                    .limit(limit)
                    .collect(Collectors.toList());

        } catch (Exception e) {
            failures.record(SearchResultType.ASSET, e);
            return Collections.emptyList();
        }
    }

    private record TransactionMatches(
            List<SearchResultDto> direct, List<SearchResultDto> partial) {}

    private TransactionMatches searchTransactions(
            Long userId, String query, int limit, boolean regex, SearchFailures failures) {
        try {
            Predicate<String> keyword = RegexSearchUtil.matcher(query, regex);
            List<Transaction> indexed = indexedTransactions(userId, query, limit, regex);

            // Older tokens may retain accents and parent tokens do not cover split text.
            List<Transaction> transactions =
                    transactionRepository.findByUserId(userId).stream()
                            .filter(t -> !Boolean.TRUE.equals(t.getIsDeleted()))
                            .toList();
            Map<Long, List<TransactionSplitResponse>> splits =
                    transactionSplitService.getSplitsForTransactions(
                            transactions.stream().map(Transaction::getId).toList());
            Map<Long, Transaction> matches = new LinkedHashMap<>();
            Stream.concat(indexed.stream(), transactions.stream())
                    .filter(
                            t ->
                                    TransactionSearchText.matches(
                                            t, splits.getOrDefault(t.getId(), List.of()), keyword))
                    .forEach(t -> matches.putIfAbsent(t.getId(), t));
            List<SearchResultDto> direct =
                    transactionResults(matches.values().stream(), query, limit, failures);
            Stream<Transaction> partial =
                    indexed.stream().filter(t -> !matches.containsKey(t.getId()));
            return new TransactionMatches(
                    direct, transactionResults(partial, query, limit - direct.size(), failures));

        } catch (Exception e) {
            failures.record(SearchResultType.TRANSACTION, e);
            return new TransactionMatches(List.of(), List.of());
        }
    }

    private List<SearchResultDto> transactionResults(
            Stream<Transaction> transactions, String query, int limit, SearchFailures failures) {
        return transactions
                .limit(limit)
                .map(t -> buildTransactionSearchResult(t, query, failures))
                .filter(Objects::nonNull)
                .toList();
    }

    private List<Transaction> indexedTransactions(
            Long userId, String query, int limit, boolean regex) {
        SecretKey contextKey = org.openfinance.security.EncryptionContext.getKey();
        if (regex || contextKey == null) return List.of();
        SecretKey searchKey = searchTokenService.deriveSearchKey(contextKey);
        return searchTokenService.search(userId, "TRANSACTION", query, searchKey, limit).stream()
                .map(id -> transactionRepository.findById(id).orElse(null))
                .filter(Objects::nonNull)
                .filter(t -> Objects.equals(t.getUserId(), userId))
                .filter(t -> !Boolean.TRUE.equals(t.getIsDeleted()))
                .toList();
    }

    private boolean matchesAccountText(Account account, String query, boolean regex) {
        return RegexSearchUtil.matchesAny(
                query,
                regex,
                account.getName(),
                account.getDescription(),
                account.getAccountNumber(),
                account.getInstitution() == null ? null : account.getInstitution().getName());
    }

    private boolean matchesAssetText(Asset asset, String query, boolean regex) {
        return RegexSearchUtil.matchesAny(
                query,
                regex,
                asset.getName(),
                asset.getSymbol(),
                asset.getNotes(),
                asset.getBrand(),
                asset.getModel(),
                asset.getSerialNumber());
    }

    private BigDecimal accountSearchBalance(Account account, Long userId) {
        // Use the account page's valuation rules for cash plus eligible investment holdings.
        return account.holdsInvestments()
                ? accountService.getAccountById(account.getId(), userId).getBalance()
                : account.getBalance();
    }

    /** Searches accounts by name, description, account number and institution. */
    private List<SearchResultDto> searchAccounts(
            Long userId, String query, int limit, boolean regex, SearchFailures failures) {
        try {
            List<Account> accounts = accountRepository.findByUserIdWithInstitution(userId);

            // Holdings are decrypted while valuing investment accounts. Stay on this search
            // worker, which carries the user's encryption context.
            return accounts.stream()
                    .map(
                            account -> {
                                try {
                                    String decryptedName = account.getName();
                                    if (matchesAccountText(account, query, regex)) {

                                        return SearchResultDto.builder()
                                                .resultType(SearchResultType.ACCOUNT)
                                                .id(account.getId())
                                                .title(decryptedName)
                                                .subtitle(account.getType().name())
                                                .amount(accountSearchBalance(account, userId))
                                                .currency(account.getCurrency())
                                                .icon(getAccountTypeIcon(account.getType()))
                                                .color(getAccountTypeColor(account.getType()))
                                                .createdAt(account.getCreatedAt())
                                                .updatedAt(account.getUpdatedAt())
                                                .build();
                                    }
                                    return null;
                                } catch (Exception e) {
                                    failures.record(SearchResultType.ACCOUNT, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .limit(limit)
                    .collect(Collectors.toList());

        } catch (Exception e) {
            failures.record(SearchResultType.ACCOUNT, e);
            return Collections.emptyList();
        }
    }

    /** Searches assets by name, symbol, notes and physical identifiers. */
    private List<SearchResultDto> searchAssets(
            Long userId, String query, int limit, boolean regex, SearchFailures failures) {
        try {
            List<Asset> assets = assetRepository.findByUserId(userId);

            return assets.parallelStream()
                    .map(
                            asset -> {
                                try {
                                    String decryptedName = asset.getName();

                                    if (matchesAssetText(asset, query, regex)) {

                                        BigDecimal value = asset.getTotalValue();

                                        return SearchResultDto.builder()
                                                .resultType(SearchResultType.ASSET)
                                                .id(asset.getId())
                                                .title(decryptedName)
                                                .subtitle(
                                                        asset.getSymbol() != null
                                                                ? asset.getSymbol()
                                                                : asset.getType().name())
                                                .amount(value)
                                                .currency(asset.getCurrency())
                                                .date(asset.getPurchaseDate())
                                                .icon(getAssetTypeIcon(asset.getType()))
                                                .color("#10b981")
                                                .createdAt(asset.getCreatedAt())
                                                .updatedAt(asset.getUpdatedAt())
                                                .build();
                                    }
                                    return null;
                                } catch (Exception e) {
                                    failures.record(SearchResultType.ASSET, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .limit(limit)
                    .collect(Collectors.toList());

        } catch (Exception e) {
            failures.record(SearchResultType.ASSET, e);
            return Collections.emptyList();
        }
    }

    /** Searches real estate properties by name, address and notes. */
    private List<SearchResultDto> searchRealEstate(
            Long userId, String query, int limit, boolean regex, SearchFailures failures) {
        try {
            List<RealEstateProperty> properties = realEstateRepository.findByUserId(userId);

            return properties.parallelStream()
                    .filter(RealEstateProperty::isActive)
                    .map(
                            property -> {
                                try {
                                    String decryptedName = property.getName();
                                    String decryptedAddress = property.getAddress();

                                    if (RegexSearchUtil.matchesAny(
                                            query,
                                            regex,
                                            decryptedName,
                                            decryptedAddress,
                                            property.getNotes())) {

                                        BigDecimal currentValue =
                                                new BigDecimal(property.getCurrentValue());

                                        return SearchResultDto.builder()
                                                .resultType(SearchResultType.REAL_ESTATE)
                                                .id(property.getId())
                                                .title(decryptedName)
                                                .subtitle(decryptedAddress)
                                                .amount(currentValue)
                                                .currency(property.getCurrency())
                                                .date(property.getPurchaseDate())
                                                .icon("Home")
                                                .color("#8b5cf6")
                                                .createdAt(property.getCreatedAt())
                                                .updatedAt(property.getUpdatedAt())
                                                .build();
                                    }
                                    return null;
                                } catch (Exception e) {
                                    failures.record(SearchResultType.REAL_ESTATE, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .limit(limit)
                    .collect(Collectors.toList());

        } catch (Exception e) {
            failures.record(SearchResultType.REAL_ESTATE, e);
            return Collections.emptyList();
        }
    }

    /** Searches liabilities by name and notes. */
    private List<SearchResultDto> searchLiabilities(
            Long userId, String query, int limit, boolean regex, SearchFailures failures) {
        try {
            List<Liability> liabilities =
                    liabilityRepository.findByUserIdOrderByCreatedAtDesc(userId);

            return liabilities.parallelStream()
                    .map(
                            liability -> {
                                try {
                                    String decryptedName = liability.getName();

                                    if (RegexSearchUtil.matchesAny(
                                            query, regex, decryptedName, liability.getNotes())) {

                                        BigDecimal currentBalance =
                                                new BigDecimal(liability.getCurrentBalance());

                                        return SearchResultDto.builder()
                                                .resultType(SearchResultType.LIABILITY)
                                                .id(liability.getId())
                                                .title(decryptedName)
                                                .subtitle(liability.getType().name())
                                                .amount(currentBalance)
                                                .currency(liability.getCurrency())
                                                .date(liability.getStartDate())
                                                .icon("CreditCard")
                                                .color("#ef4444")
                                                .createdAt(liability.getCreatedAt())
                                                .updatedAt(liability.getUpdatedAt())
                                                .build();
                                    }
                                    return null;
                                } catch (Exception e) {
                                    failures.record(SearchResultType.LIABILITY, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .limit(limit)
                    .collect(Collectors.toList());

        } catch (Exception e) {
            failures.record(SearchResultType.LIABILITY, e);
            return Collections.emptyList();
        }
    }

    /** Searches budgets by notes or category name. */
    private List<SearchResultDto> searchBudgets(
            Long userId, String query, int limit, boolean regex, SearchFailures failures) {
        try {
            List<Budget> budgets = budgetRepository.findByUserId(userId);

            return budgets.parallelStream()
                    .map(
                            budget -> {
                                try {
                                    String notes = budget.getNotes();
                                    // Category name handling
                                    Category category = budget.getCategory();
                                    String categoryName;
                                    categoryName = category.getName();
                                    String period = budget.getPeriod().name();

                                    if (RegexSearchUtil.matchesAny(
                                            query, regex, notes, categoryName, period)) {

                                        BigDecimal amount = BudgetSchedule.amount(budget);

                                        return SearchResultDto.builder()
                                                .resultType(SearchResultType.BUDGET)
                                                .id(budget.getId())
                                                .title(categoryName)
                                                .subtitle(period)
                                                .amount(amount)
                                                .currency(budget.getCurrency())
                                                .icon("PieChart")
                                                .color(budget.getCategory().getColor())
                                                .snippet(
                                                        createSnippet(
                                                                categoryName, notes, query, 100))
                                                .createdAt(budget.getCreatedAt())
                                                .updatedAt(budget.getUpdatedAt())
                                                .build();
                                    }
                                    return null;
                                } catch (Exception e) {
                                    failures.record(SearchResultType.BUDGET, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .limit(limit)
                    .collect(Collectors.toList());
        } catch (Exception e) {
            failures.record(SearchResultType.BUDGET, e);
            return Collections.emptyList();
        }
    }

    /** Searches recurring transactions by description, notes or payee. */
    private List<SearchResultDto> searchRecurringTransactions(
            Long userId, String query, int limit, boolean regex, SearchFailures failures) {
        try {
            List<RecurringTransaction> recurring =
                    recurringTransactionRepository.findByUserId(userId);

            return recurring.stream()
                    .map(
                            rt -> {
                                try {
                                    String description = rt.getDescription();
                                    String notes = rt.getNotes();

                                    if (RegexSearchUtil.matchesAny(
                                            query, regex, description, notes, rt.getPayee())) {

                                        return SearchResultDto.builder()
                                                .resultType(SearchResultType.RECURRING_TRANSACTION)
                                                .id(rt.getId())
                                                .title(description)
                                                .frequency(rt.getFrequency())
                                                .transactionType(rt.getType())
                                                .amount(rt.getAmount())
                                                .currency(rt.getCurrency())
                                                .date(rt.getNextOccurrence())
                                                .icon("RefreshCw")
                                                .color(
                                                        rt.getType() == TransactionType.INCOME
                                                                ? "#10b981"
                                                                : "#ef4444")
                                                .snippet(
                                                        createSnippet(
                                                                description, notes, query, 100))
                                                .createdAt(rt.getCreatedAt())
                                                .updatedAt(rt.getUpdatedAt())
                                                .build();
                                    }
                                    return null;
                                } catch (Exception e) {
                                    failures.record(SearchResultType.RECURRING_TRANSACTION, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .limit(limit)
                    .collect(Collectors.toList());
        } catch (Exception e) {
            failures.record(SearchResultType.RECURRING_TRANSACTION, e);
            return Collections.emptyList();
        }
    }

    /**
     * Resolve only the user's own categories, including legacy trees with missing or cyclic
     * parents.
     */
    private String categoryPath(Category category, Map<Long, Category> byId) {
        List<String> names = new ArrayList<>();
        Set<Long> visited = new HashSet<>();
        Category node = category;
        while (node != null && visited.add(node.getId())) {
            names.add(node.getName());
            node = node.getParentId() == null ? null : byId.get(node.getParentId());
        }
        return String.join(" / ", names.reversed());
    }

    /** Searches categories by name. */
    private List<SearchResultDto> searchCategories(
            Long userId, String query, int limit, boolean regex, SearchFailures failures) {
        try {
            List<Category> categories = categoryRepository.findByUserId(userId);

            Map<Long, Category> byId = new LinkedHashMap<>();
            categories.forEach(category -> byId.put(category.getId(), category));

            return categories.stream()
                    .map(
                            category -> {
                                try {
                                    String name = category.getName();

                                    if (RegexSearchUtil.matches(name, query, regex)) {
                                        return SearchResultDto.builder()
                                                .resultType(SearchResultType.CATEGORY)
                                                .id(category.getId())
                                                .title(categoryPath(category, byId))
                                                .icon(
                                                        category.getIcon() != null
                                                                ? category.getIcon()
                                                                : "Tag")
                                                .color(category.getColor())
                                                .createdAt(category.getCreatedAt())
                                                .updatedAt(category.getUpdatedAt())
                                                .build();
                                    }
                                    return null;
                                } catch (Exception e) {
                                    failures.record(SearchResultType.CATEGORY, e);
                                    return null;
                                }
                            })
                    .filter(Objects::nonNull)
                    .limit(limit)
                    .collect(Collectors.toList());
        } catch (Exception e) {
            failures.record(SearchResultType.CATEGORY, e);
            return Collections.emptyList();
        }
    }

    /**
     * Parses a SQLite timestamp string that may have nanosecond precision (e.g.
     * "2026-04-04T22:34:36.916729129") which the JDBC getTimestamp() cannot handle.
     */
    private static final DateTimeFormatter SQLITE_TS_FORMATTER =
            new DateTimeFormatterBuilder()
                    .appendPattern("yyyy-MM-dd'T'HH:mm:ss")
                    .optionalStart()
                    .appendLiteral('.')
                    .appendFraction(ChronoField.NANO_OF_SECOND, 0, 9, false)
                    .optionalEnd()
                    .optionalStart()
                    .appendPattern(" HH:mm:ss")
                    .optionalEnd()
                    .toFormatter();

    private LocalDateTime parseSqliteTimestamp(String ts) {
        if (ts == null) return null;
        try {
            // Handle both "yyyy-MM-ddTHH:mm:ss..." and "yyyy-MM-dd HH:mm:ss..." formats
            String normalised = ts.replace(' ', 'T');
            return LocalDateTime.parse(normalised, SQLITE_TS_FORMATTER);
        } catch (Exception e) {
            log.debug("Could not parse timestamp '{}', using current time as fallback", ts);
            return LocalDateTime.now();
        }
    }

    /** Builds a SearchResultDto from a Transaction entity. */
    private SearchResultDto buildTransactionSearchResult(
            Transaction t, String query, SearchFailures failures) {
        try {
            String desc = t.getDescription() != null ? t.getDescription() : "No description";
            String notes = t.getNotes();

            List<String> tags = Collections.emptyList();
            if (t.getTags() != null && !t.getTags().isEmpty()) {
                tags = Arrays.asList(t.getTags().split(","));
            }

            return SearchResultDto.builder()
                    .resultType(SearchResultType.TRANSACTION)
                    .id(t.getId())
                    .title(desc)
                    .subtitle(null) // Account name not eagerly loaded
                    .amount(t.getAmount())
                    .currency(t.getCurrency())
                    .date(t.getDate())
                    .icon("Receipt")
                    .tags(tags)
                    .snippet(createSnippet(desc, notes, query, 100))
                    .createdAt(t.getCreatedAt())
                    .updatedAt(t.getUpdatedAt())
                    .build();
        } catch (Exception e) {
            failures.record(SearchResultType.TRANSACTION, e);
            return null;
        }
    }

    /** Creates a snippet of text showing matched keywords. */
    private String createSnippet(String description, String notes, String query, int maxLength) {
        String text = description != null ? description : "";
        if (notes != null && !notes.isEmpty()) {
            text += (text.isEmpty() ? "" : " - ") + notes;
        }

        if (text.length() <= maxLength) {
            return text;
        }

        // Try to find query in text and show context
        String firstWord = query.strip().split("\\s+", 2)[0];
        int index = RegexSearchUtil.literalIndexOf(text, firstWord);

        if (index >= 0) {
            int start = Math.max(0, index - 30);
            int end = Math.min(text.length(), index + firstWord.length() + 70);
            String snippet = text.substring(start, end);
            return (start > 0 ? "..." : "") + snippet + (end < text.length() ? "..." : "");
        }

        // No match found, just return start of text
        return text.substring(0, Math.min(maxLength, text.length())) + "...";
    }

    /** Gets icon name for account type. */
    private String getAccountTypeIcon(AccountType type) {
        return switch (type) {
            case CHECKING -> "Banknote";
            case SAVINGS -> "PiggyBank";
            case LOCKED_SAVINGS -> "LockKeyhole";
            case INVESTMENT -> "TrendingUp";
            case CREDIT_CARD -> "CreditCard";
            case CASH -> "Wallet";
            case OTHER -> "Briefcase";
        };
    }

    /** Gets color code for account type. */
    private String getAccountTypeColor(AccountType type) {
        return switch (type) {
            case CHECKING -> "#3b82f6";
            case SAVINGS -> "#10b981";
            case LOCKED_SAVINGS -> "#b38a41";
            case INVESTMENT -> "#8b5cf6";
            case CREDIT_CARD -> "#ef4444";
            case CASH -> "#6b7280";
            case OTHER -> "#9ca3af";
        };
    }

    /** Gets icon name for asset type. */
    private String getAssetTypeIcon(AssetType type) {
        return switch (type) {
            case STOCK -> "TrendingUp";
            case BOND -> "FileText";
            case CRYPTO -> "Bitcoin";
            case MUTUAL_FUND -> "PieChart";
            case ETF -> "BarChart";
            case COMMODITY -> "Package";
            case REAL_ESTATE -> "Home";
            case VEHICLE -> "Car";
            case JEWELRY -> "Gem";
            case COLLECTIBLE -> "Star";
            case ELECTRONICS -> "Laptop";
            case FURNITURE -> "Armchair";
            case OTHER -> "DollarSign";
        };
    }

    /**
     * Runs a supplier with the given encryption key set in EncryptionContext, ensuring cleanup
     * afterwards. Used to propagate the request-thread key to ForkJoinPool worker threads.
     */
    private <T> T withEncryptionKey(
            java.time.Clock calendar, SecretKey key, java.util.function.Supplier<T> supplier) {
        if (key != null) {
            org.openfinance.security.EncryptionContext.setKey(key);
        }
        try (org.openfinance.util.ReportingClock.Scope ignored =
                org.openfinance.util.ReportingClock.use(calendar)) {
            return supplier.get();
        } finally {
            org.openfinance.security.EncryptionContext.clear();
        }
    }
}
