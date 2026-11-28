package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import java.util.Locale;
import java.util.Optional;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.BudgetProgressResponse;
import org.openfinance.dto.InsightResponse;
import org.openfinance.entity.Budget;
import org.openfinance.entity.Category;
import org.openfinance.entity.InsightType;
import org.openfinance.entity.RecurringFrequency;
import org.openfinance.entity.RecurringTransaction;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.entity.User;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.BudgetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.InsightRepository;
import org.openfinance.repository.RecurringTransactionRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.repository.UserSettingsRepository;
import org.openfinance.service.ai.AIProvider;
import org.openfinance.service.ai.AIProviderException;
import org.openfinance.service.ai.AIRequestLimits;
import org.openfinance.service.ai.WebSearchQuery;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.context.support.ResourceBundleMessageSource;
import reactor.core.publisher.Mono;

@ExtendWith(MockitoExtension.class)
class InsightServiceTest {
    @Mock InsightRepository insightRepository;
    @Mock InsightWriter insightWriter;
    @Mock TransactionRepository transactionRepository;
    @Mock TransactionSplitRepository transactionSplitRepository;
    @Mock BudgetRepository budgetRepository;
    @Mock AccountRepository accountRepository;
    @Mock CategoryRepository categoryRepository;
    @Mock UserRepository userRepository;
    @Mock UserSettingsRepository userSettingsRepository;
    @Mock RecurringTransactionRepository recurringTransactionRepository;
    @Mock DefaultCurrencyProvider defaultCurrencyProvider;
    @Mock NetWorthService netWorthService;
    @Mock BudgetService budgetService;
    @Mock ExchangeRateService exchangeRateService;
    @Mock AIProvider aiProvider;
    @Spy ObjectMapper objectMapper = new ObjectMapper();
    @Spy AIRequestLimits requestLimits = new AIRequestLimits();

    @Spy
    org.openfinance.config.BusinessRulesProperties businessRules =
            new org.openfinance.config.BusinessRulesProperties();

    @Spy ResourceBundleMessageSource messageSource = messages();
    @InjectMocks InsightService service;

    private static ResourceBundleMessageSource messages() {
        ResourceBundleMessageSource source = new ResourceBundleMessageSource();
        source.setBasename("i18n/messages");
        source.setDefaultEncoding("UTF-8");
        source.setFallbackToSystemLocale(false);
        return source;
    }

    private String provenance() {
        return ",\"currency\":\"EUR\",\"country\":\"FR\",\"asOf\":\""
                + LocalDate.now()
                + "\",\"sourceUrl\":\"https://example.test/statistics\"}";
    }

    @BeforeEach
    void setup() {
        LocaleContextHolder.setLocale(Locale.ENGLISH);
        lenient()
                .when(userRepository.findById(1L))
                .thenReturn(Optional.of(User.builder().id(1L).build()));
        lenient().when(defaultCurrencyProvider.resolveForUser(1L)).thenReturn("EUR");
        lenient()
                .when(netWorthService.calculateTotalAssets(1L, "EUR"))
                .thenReturn(new BigDecimal("3600"));
        lenient()
                .when(netWorthService.calculateTotalLiabilities(1L, "EUR"))
                .thenReturn(BigDecimal.ZERO);
        lenient()
                .when(insightWriter.replaceGenerated(eq(1L), anyList(), anySet()))
                .thenAnswer(i -> i.getArgument(1));
        lenient()
                .when(exchangeRateService.convert(any(), anyString(), eq("EUR")))
                .thenAnswer(
                        i ->
                                ((BigDecimal) i.getArgument(0))
                                        .multiply(
                                                "USD".equals(i.getArgument(1))
                                                        ? new BigDecimal("0.8")
                                                        : BigDecimal.ONE));
        lenient()
                .when(exchangeRateService.convert(any(), anyString(), eq("EUR"), any()))
                .thenAnswer(
                        i ->
                                ((BigDecimal) i.getArgument(0))
                                        .multiply(
                                                "USD".equals(i.getArgument(1))
                                                        ? new BigDecimal("0.5")
                                                        : BigDecimal.ONE));
        lenient()
                .when(transactionRepository.findByUserIdAndType(1L, TransactionType.INCOME))
                .thenReturn(List.of(tx("2000", "EUR", TransactionType.INCOME)));
        lenient()
                .when(aiProvider.searchWeb(any()))
                .thenReturn(Mono.just("https://example.test/statistics"));
        lenient()
                .when(aiProvider.sendPrompt(anyString(), anyString()))
                .thenAnswer(
                        i -> {
                            String prompt = i.getArgument(0);
                            return Mono.just(
                                    prompt.startsWith("You are a tax")
                                            ? "{\"baseRate\":20,\"topRate\":40,\"standardDeduction\":1000"
                                                    + provenance()
                                            : prompt.startsWith("Review these")
                                                    ? "[]"
                                                    : "{\"medianIncome\":2500,\"medianNetWorth\":150000"
                                                            + provenance());
                        });
    }

    @AfterEach
    void tearDown() {
        LocaleContextHolder.resetLocaleContext();
    }

    @Test
    void usesCanonicalNetWorthAndBudgetProgress() {
        Category category = Category.builder().id(3L).name("Food").build();
        when(budgetRepository.findActiveByUserIdAndDate(1L, LocalDate.now()))
                .thenReturn(List.of(Budget.builder().id(5L).category(category).build()));
        when(budgetService.calculateBudgetProgress(5L, 1L))
                .thenReturn(
                        BudgetProgressResponse.builder()
                                .budgeted(new BigDecimal("100"))
                                .spent(new BigDecimal("170"))
                                .percentageSpent(new BigDecimal("170"))
                                .currency("EUR")
                                .build());
        List<InsightResponse> results = service.generateInsights(1L);
        assertThat(results)
                .filteredOn(i -> i.getType() == InsightType.BUDGET_WARNING)
                .singleElement()
                .satisfies(i -> assertThat(i.getDescription()).contains("70", "70%"));
        assertThat(results)
                .filteredOn(i -> i.getTitle().equals("Net Worth Assessment"))
                .singleElement()
                .satisfies(
                        i ->
                                assertThat(i.getDescription())
                                        .contains("3600 EUR", "Unverified AI estimate"));
        verify(netWorthService).calculateTotalAssets(1L, "EUR");
        verify(insightRepository, never()).deleteByUser_Id(anyLong());
    }

    @Test
    void keepsRecurringTotalsWhenOptionalCompetitorDataIsUnavailable() {
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                .thenReturn(List.of(recurring(1L, "EUR"), recurring(2L, "USD")));
        when(aiProvider.sendPrompt(startsWith("Review these"), anyString()))
                .thenReturn(Mono.error(new IllegalStateException("No sourced offers")));
        InsightService.GenerationResult result = service.generateInsightsDetailed(1L);
        assertThat(result.insights())
                .filteredOn(i -> i.getTitle().equals("Recurring Expenses Summary"))
                .singleElement()
                .satisfies(
                        i ->
                                assertThat(i.getDescription())
                                        .contains("180 EUR/month", "2160 EUR/year"));
        assertThat(result.unavailableSources()).contains(InsightType.RECURRING_BILLING);
    }

    @Test
    void convertsRecurringCostsAndHistoricalIncomeBeforeSumming() {
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                .thenReturn(List.of(recurring(1L, "EUR"), recurring(2L, "USD")));
        when(transactionRepository.findByUserIdAndType(1L, TransactionType.INCOME))
                .thenReturn(List.of(tx("2000", "USD", TransactionType.INCOME)));
        List<InsightResponse> results = service.generateInsights(1L);
        assertThat(results)
                .filteredOn(i -> i.getTitle().equals("Recurring Expenses Summary"))
                .singleElement()
                .satisfies(i -> assertThat(i.getDescription()).contains("180 EUR/month", "18%"));
        verify(exchangeRateService, atLeastOnce())
                .convert(new BigDecimal("2000"), "USD", "EUR", LocalDate.now());
    }

    @Test
    void readsPlaintextCategoriesForSubscriptionAndDeductionRules() {
        Category subscriptions =
                Category.builder()
                        .id(1L)
                        .name("Subscriptions")
                        .nameKey("category.subscriptions")
                        .build();
        Category donations =
                Category.builder().id(2L).name("Donations").nameKey("category.donations").build();

        when(categoryRepository.findByUserId(1L)).thenReturn(List.of(subscriptions, donations));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        eq(List.of(1L)), any(), any(), eq(1L)))
                .thenReturn(List.of(tx("80", "EUR", TransactionType.EXPENSE)));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        eq(List.of(2L)), any(), any(), eq(1L)))
                .thenReturn(List.of(tx("50", "EUR", TransactionType.EXPENSE)));
        List<InsightResponse> results = service.generateInsights(1L);
        assertThat(results)
                .extracting(InsightResponse::getTitle)
                .contains("Subscription Review Opportunity", "Potential Tax Deductions");
    }

    @Test
    void externalFailureStillPublishesLocalInsightsAndRetainsUnavailableSources() {
        when(aiProvider.sendPrompt(anyString(), anyString()))
                .thenReturn(Mono.error(new AIProviderException("fixture", "unavailable")));
        InsightService.GenerationResult result = service.generateInsightsDetailed(1L);
        assertThat(result.unavailableSources())
                .contains(InsightType.REGION_COMPARISON, InsightType.TAX_OBLIGATION);
        verify(insightWriter)
                .replaceGenerated(
                        eq(1L),
                        anyList(),
                        argThat(
                                types ->
                                        types.contains(InsightType.REGION_COMPARISON)
                                                && types.contains(InsightType.TAX_OBLIGATION)));
    }

    @Test
    void onlyThePrivateComparisonReceivesTheRecurringNameAndCost() {
        RecurringTransaction expense = recurring(891L, "EUR");
        expense.setDescription("Northstar Family Plan");
        expense.setAmount(new BigDecimal("143.29"));
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                .thenReturn(List.of(expense));
        service.generateInsights(1L);
        var queries = org.mockito.ArgumentCaptor.forClass(WebSearchQuery.class);
        verify(aiProvider, times(3)).searchWeb(queries.capture());
        assertThat(queries.getAllValues())
                .extracting(WebSearchQuery::terms)
                .satisfiesExactly(
                        benchmark ->
                                assertThat(benchmark)
                                        .contains("household")
                                        .doesNotContain("France", "EUR"),
                        tax ->
                                assertThat(tax)
                                        .contains("income tax")
                                        .doesNotContain("France", "EUR"),
                        plans ->
                                assertThat(plans)
                                        .contains("subscription prices")
                                        .doesNotContain("Northstar", "France", "EUR", "143.29"));
        verify(aiProvider)
                .sendPrompt(
                        argThat(
                                text ->
                                        text.contains("Northstar Family Plan")
                                                && text.contains("143.29")
                                                && text.contains("891")),
                        contains("https://example.test/statistics"));
    }

    @Test
    void reviewEverySearchSkipsAllExternalResearchAndKeepsLocalRecurringTotals() {
        when(userSettingsRepository.findByUserId(1L))
                .thenReturn(
                        java.util.Optional.of(
                                org.openfinance.entity.UserSettings.builder()
                                        .reviewWebSearches(true)
                                        .build()));
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                .thenReturn(List.of(recurring(1L, "EUR")));
        assertThat(service.generateInsightsDetailed(1L).insights())
                .anyMatch(i -> i.getType() == InsightType.RECURRING_BILLING);
        verify(aiProvider, never()).searchWeb(any());
    }

    @Test
    void rejectsNegativeTaxParametersWithoutSavingThem() {
        when(aiProvider.sendPrompt(startsWith("You are a tax"), anyString()))
                .thenReturn(
                        Mono.just(
                                "{\"baseRate\":-25,\"topRate\":40,\"standardDeduction\":-1000"
                                        + provenance()));
        InsightService.GenerationResult result = service.generateInsightsDetailed(1L);
        assertThat(result.unavailableSources()).contains(InsightType.TAX_OBLIGATION);
        assertThat(result.insights())
                .noneMatch(insight -> insight.getType() == InsightType.TAX_OBLIGATION);
    }

    @Test
    void rejectsUnownedCompetitorSuggestions() {
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                .thenReturn(List.of(recurring(1L, "EUR")));
        when(aiProvider.sendPrompt(startsWith("Review these"), anyString()))
                .thenReturn(Mono.just("[{\"originalServiceId\":999,\"potentialSavings\":999999}]"));
        InsightService.GenerationResult result = service.generateInsightsDetailed(1L);
        assertThat(result.unavailableSources()).contains(InsightType.RECURRING_BILLING);
        assertThat(result.insights())
                .filteredOn(insight -> insight.getType() == InsightType.RECURRING_BILLING)
                .singleElement()
                .satisfies(
                        insight -> {
                            assertThat(insight.getTitle()).isEqualTo("Recurring Expenses Summary");
                            assertThat(insight.getDescription())
                                    .contains("100 EUR/month")
                                    .doesNotContain("999999");
                        });
    }

    @Test
    void missingFxNeverFallsBackToRawCurrencyAmounts() {
        when(transactionRepository.findByUserIdAndType(1L, TransactionType.INCOME))
                .thenReturn(List.of(tx("100", "USD", TransactionType.INCOME)));
        when(exchangeRateService.convert(any(), eq("USD"), eq("EUR"), any()))
                .thenThrow(new IllegalStateException("No rate"));
        InsightService.GenerationResult result = service.generateInsightsDetailed(1L);
        assertThat(result.unavailableSources())
                .contains(InsightType.REGION_COMPARISON, InsightType.TAX_OBLIGATION);
        assertThat(result.insights())
                .noneMatch(
                        insight ->
                                insight.getType() == InsightType.REGION_COMPARISON
                                        || insight.getType() == InsightType.TAX_OBLIGATION);
    }

    private Transaction tx(String amount, String currency, TransactionType type) {
        return Transaction.builder()
                .amount(new BigDecimal(amount))
                .currency(currency)
                .type(type)
                .date(LocalDate.now())
                .isDeleted(false)
                .build();
    }

    @Test
    void spendingInsightsUseOnlyCategorySplitsAndTheirHistoricalExchangeRates() {
        LocalDate today = LocalDate.now();
        when(categoryRepository.findByUserId(1L))
                .thenReturn(List.of(Category.builder().id(31L).name("Food").build()));
        Transaction current = tx("1000", "USD", TransactionType.EXPENSE);
        Transaction previous = tx("800", "USD", TransactionType.EXPENSE);
        previous.setDate(today.minusDays(40));
        Transaction refund = tx("5000", "EUR", TransactionType.INCOME);
        Transaction transfer = tx("9000", "EUR", TransactionType.EXPENSE);
        transfer.setTransferId("internal");
        Transaction deleted = tx("9000", "EUR", TransactionType.EXPENSE);
        deleted.setIsDeleted(true);
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        List.of(31L), today.minusDays(29), today, 1L))
                .thenReturn(
                        List.of(
                                split(current, "120"),
                                split(current, "200"),
                                split(refund, "5000"),
                                split(transfer, "9000"),
                                split(deleted, "9000")));
        when(transactionSplitRepository.findByCategoryIdInAndDateRange(
                        List.of(31L), today.minusDays(60), today.minusDays(30), 1L))
                .thenReturn(List.of(split(previous, "200")));

        assertThat(service.generateInsights(1L))
                .filteredOn(i -> i.getType() == InsightType.SPENDING_ANOMALY)
                .singleElement()
                .satisfies(
                        i ->
                                assertThat(i.getDescription())
                                        .contains("60", "160", "100")
                                        .doesNotContain("1000", "800", "5000", "9000"));
        verify(exchangeRateService)
                .convert(new BigDecimal("200"), "USD", "EUR", previous.getDate());
    }

    private TransactionSplit split(Transaction transaction, String amount) {
        return TransactionSplit.builder()
                .transaction(transaction)
                .categoryId(31L)
                .amount(new BigDecimal(amount))
                .build();
    }

    @Test
    @org.junit.jupiter.api.DisplayName(
            "Spending alerts compare adjacent periods and ignore transfers and deleted rows")
    void anomaliesUseOnlyRealExpensesAndDoNotOverlapPeriods() {
        LocalDate today = LocalDate.now();
        Category food = Category.builder().id(31L).name("Food").build();
        when(categoryRepository.findByUserId(1L)).thenReturn(List.of(food));
        Transaction deleted = tx("9000", "EUR", TransactionType.EXPENSE);
        deleted.setIsDeleted(true);
        Transaction transfer = tx("8000", "EUR", TransactionType.EXPENSE);
        transfer.setTransferId("internal");
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        List.of(31L), today.minusDays(29), today, 1L))
                .thenReturn(List.of(tx("160", "EUR", TransactionType.EXPENSE), deleted, transfer));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        List.of(31L), today.minusDays(60), today.minusDays(30), 1L))
                .thenReturn(List.of(tx("100", "EUR", TransactionType.EXPENSE)));
        assertThat(service.generateInsights(1L))
                .filteredOn(i -> i.getType() == InsightType.SPENDING_ANOMALY)
                .singleElement()
                .satisfies(
                        i ->
                                assertThat(i.getDescription())
                                        .contains("60", "160", "100")
                                        .doesNotContain("9000", "8000"));
    }

    @Test
    @org.junit.jupiter.api.DisplayName(
            "Budget warnings use the exact threshold and skip zero budgets")
    void warnsAtBudgetThresholdAndSkipsZeroBudget() {
        when(budgetRepository.findActiveByUserIdAndDate(1L, LocalDate.now()))
                .thenReturn(
                        List.of(
                                Budget.builder().id(31L).build(),
                                Budget.builder().id(32L).build()));
        when(budgetService.calculateBudgetProgress(31L, 1L))
                .thenReturn(
                        BudgetProgressResponse.builder()
                                .budgeted(new BigDecimal("100"))
                                .spent(new BigDecimal("80"))
                                .percentageSpent(new BigDecimal("80"))
                                .currency("EUR")
                                .build());
        when(budgetService.calculateBudgetProgress(32L, 1L))
                .thenReturn(
                        BudgetProgressResponse.builder()
                                .budgeted(BigDecimal.ZERO)
                                .spent(BigDecimal.ZERO)
                                .currency("EUR")
                                .build());
        assertThat(service.generateInsights(1L))
                .filteredOn(i -> i.getType() == InsightType.BUDGET_WARNING)
                .singleElement()
                .satisfies(
                        i -> {
                            assertThat(i.getPriority())
                                    .isEqualTo(org.openfinance.entity.InsightPriority.MEDIUM);
                            assertThat(i.getDescription()).contains("80", "20");
                        });
    }

    @Test
    @org.junit.jupiter.api.DisplayName("Cash warnings apply only to low cash balances")
    void cashWarningsExcludeInvestmentsAndThresholdBalances() {
        BigDecimal threshold = businessRules.getInsights().getLowBalanceThreshold();
        when(accountRepository.findByUserIdAndIsActive(1L, true))
                .thenReturn(
                        List.of(
                                org.openfinance.entity.Account.builder()
                                        .id(1L)
                                        .name("Overdrawn")
                                        .type(org.openfinance.entity.AccountType.CHECKING)
                                        .balance(new BigDecimal("-10"))
                                        .build(),
                                org.openfinance.entity.Account.builder()
                                        .id(2L)
                                        .name("Savings")
                                        .type(org.openfinance.entity.AccountType.SAVINGS)
                                        .balance(BigDecimal.ZERO)
                                        .build(),
                                org.openfinance.entity.Account.builder()
                                        .id(3L)
                                        .name("Portfolio")
                                        .type(org.openfinance.entity.AccountType.INVESTMENT)
                                        .balance(BigDecimal.ZERO)
                                        .build(),
                                org.openfinance.entity.Account.builder()
                                        .id(4L)
                                        .name("At threshold")
                                        .type(org.openfinance.entity.AccountType.CHECKING)
                                        .balance(threshold)
                                        .build()));
        assertThat(service.generateInsights(1L))
                .filteredOn(i -> i.getType() == InsightType.CASH_FLOW_WARNING)
                .extracting(InsightResponse::getDescription)
                .hasSize(2)
                .anySatisfy(d -> assertThat(d).contains("Overdrawn", "-10"))
                .anySatisfy(d -> assertThat(d).contains("Savings"));
    }

    @Test
    @org.junit.jupiter.api.DisplayName(
            "Recurring expenses normalize every frequency and use annual income fallback")
    void recurringFrequenciesAndAnnualIncomeRemainComparable() {
        List<RecurringTransaction> expenses = new java.util.ArrayList<>();
        RecurringFrequency[] frequencies = {
            RecurringFrequency.DAILY,
            RecurringFrequency.WEEKLY,
            RecurringFrequency.BIWEEKLY,
            RecurringFrequency.QUARTERLY,
            RecurringFrequency.YEARLY
        };
        String[] amounts = {"10", "10", "10", "120", "1200"};
        for (int i = 0; i < frequencies.length; i++) {
            RecurringTransaction expense = recurring((long) i + 1, "EUR");
            expense.setAmount(new BigDecimal(amounts[i]));
            expense.setFrequency(frequencies[i]);
            expenses.add(expense);
        }
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L)).thenReturn(expenses);
        Transaction income = tx("1200", "EUR", TransactionType.INCOME);
        income.setDate(LocalDate.now().minusMonths(2));
        Transaction deleted = tx("99900", "EUR", TransactionType.INCOME);
        deleted.setIsDeleted(true);
        when(transactionRepository.findByUserIdAndType(1L, TransactionType.INCOME))
                .thenReturn(List.of(income, deleted));
        List<InsightResponse> result = service.generateInsights(1L);
        assertThat(result)
                .filteredOn(i -> i.getTitle().equals("Recurring Expenses Summary"))
                .singleElement()
                .satisfies(
                        i ->
                                assertThat(i.getDescription())
                                        .contains("505 EUR/month", "6060 EUR/year", "505%"));
        assertThat(result)
                .filteredOn(
                        i ->
                                i.getType() == InsightType.RECURRING_BILLING
                                        && i.getPriority()
                                                == org.openfinance.entity.InsightPriority.HIGH)
                .hasSize(1);
    }

    @Test
    @org.junit.jupiter.api.DisplayName(
            "Sourced competitor prices yield savings computed from the user's monthly cost")
    void calculatesCompetitorSavingsFromValidatedPrices() {
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                .thenReturn(List.of(recurring(1L, "EUR")));
        when(aiProvider.sendPrompt(startsWith("Review these"), anyString()))
                .thenReturn(
                        Mono.just(
                                "```json\n[{\"originalServiceId\":1,\"competitorName\":\"Alternative\",\"competitorPrice\":72.25,\"period\":\"MONTHLY\""
                                        + provenance()
                                        + "]\n```"));
        InsightService.GenerationResult result = service.generateInsightsDetailed(1L);
        assertThat(result.unavailableSources()).doesNotContain(InsightType.RECURRING_BILLING);
        assertThat(result.insights())
                .filteredOn(i -> i.getDescription().contains("Alternative"))
                .singleElement()
                .satisfies(
                        i ->
                                assertThat(i.getDescription())
                                        .contains(
                                                "27.75",
                                                "EUR",
                                                "https://example.test/statistics",
                                                "Unverified"));
    }

    @Test
    void aboveMedianIncomeAndWealthAreComparedInReportingCurrency() {
        when(transactionRepository.findByUserIdAndType(1L, TransactionType.INCOME))
                .thenReturn(List.of(tx("5000", "EUR", TransactionType.INCOME)));
        when(netWorthService.calculateTotalAssets(1L, "EUR")).thenReturn(new BigDecimal("300000"));
        assertThat(service.generateInsights(1L))
                .filteredOn(i -> i.getType() == InsightType.REGION_COMPARISON)
                .hasSize(2)
                .anySatisfy(i -> assertThat(i.getDescription()).contains("above", "5000"))
                .anySatisfy(i -> assertThat(i.getDescription()).contains("above", "300000"));
    }

    @Test
    void emptyIncomeDoesNotInventATaxBillOrIncomeRatio() {
        when(transactionRepository.findByUserIdAndType(1L, TransactionType.INCOME))
                .thenReturn(List.of());
        assertThat(service.generateInsights(1L))
                .noneMatch(i -> i.getType() == InsightType.TAX_OBLIGATION);
    }

    @Test
    void cleanupDeletesOnlySnapshotsOlderThanSevenDays() {
        when(insightRepository.deleteByCreatedAtBefore(any())).thenReturn(3L);
        java.time.LocalDateTime before = java.time.LocalDateTime.now().minusDays(7);
        assertThat(service.cleanupOldInsights()).isEqualTo(3L);
        verify(insightRepository)
                .deleteByCreatedAtBefore(
                        argThat(
                                cutoff ->
                                        !cutoff.isBefore(before)
                                                && !cutoff.isAfter(
                                                        java.time.LocalDateTime.now()
                                                                .minusDays(7))));
    }

    private RecurringTransaction recurring(Long id, String currency) {
        return RecurringTransaction.builder()
                .id(id)
                .type(TransactionType.EXPENSE)
                .description("Service " + id)
                .amount(new BigDecimal("100"))
                .currency(currency)
                .frequency(RecurringFrequency.MONTHLY)
                .build();
    }

    @ParameterizedTest
    @CsvSource(
            value = {
                "subscription,category.subscription",
                "streaming,category.streaming",
                "membership,category.membership",
                "subscription,NULL",
                "streaming,NULL",
                "membership,NULL"
            },
            nullValues = "NULL")
    void recognizesCanonicalAndCustomSubscriptionNamesInAnyServerLocale(String name, String key) {
        Locale original = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            Category category =
                    Category.builder()
                            .id(31L)
                            .name(name.toUpperCase(Locale.ROOT))
                            .nameKey(key)
                            .build();
            when(categoryRepository.findByUserId(1L)).thenReturn(List.of(category));
            when(transactionRepository.findByCategoryIdInAndDateRange(
                            eq(List.of(31L)), any(), any(), eq(1L)))
                    .thenReturn(List.of(tx("80", "EUR", TransactionType.EXPENSE)));
            assertThat(service.generateInsights(1L))
                    .filteredOn(i -> i.getType() == InsightType.SAVINGS_OPPORTUNITY)
                    .singleElement()
                    .satisfies(i -> assertThat(i.getDescription()).contains("80"));
        } finally {
            Locale.setDefault(original);
        }
    }

    @ParameterizedTest
    @CsvSource(
            value = {
                "custom,category.charity",
                "custom,category.professional",
                "custom,category.education",
                "custom,category.retirement",
                "DONATION,NULL",
                "CHARITY,NULL",
                "PROFESSIONAL,NULL",
                "EDUCATION,NULL",
                "RETIREMENT,NULL",
                "RETRAITE,NULL",
                "ORDINARY,NULL"
            },
            nullValues = "NULL")
    void deductionCandidatesUseCanonicalKeysAndLocalizedCustomNames(String name, String key) {
        Category category = Category.builder().id(31L).name(name).nameKey(key).build();
        when(categoryRepository.findByUserId(1L)).thenReturn(List.of(category));
        when(transactionRepository.findByCategoryIdInAndDateRange(
                        eq(List.of(31L)), any(), any(), eq(1L)))
                .thenReturn(List.of(tx("50", "EUR", TransactionType.EXPENSE)));
        List<InsightResponse> deductions =
                service.generateInsights(1L).stream()
                        .filter(i -> i.getTitle().equals("Potential Tax Deductions"))
                        .toList();
        if (name.equals("ORDINARY")) assertThat(deductions).isEmpty();
        else
            assertThat(deductions)
                    .singleElement()
                    .satisfies(i -> assertThat(i.getDescription()).contains("600 EUR"));
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "not-array",
                "too-many",
                "unknown-id",
                "duplicate-id",
                "wrong-period",
                "blank-name",
                "long-name",
                "same-price",
                "valid"
            })
    void sourcedCompetitorSuggestionsRejectInconsistentOffersButRetainLocalTotals(String condition)
            throws Exception {
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                .thenReturn(List.of(recurring(1L, "EUR"), recurring(2L, "EUR")));
        com.fasterxml.jackson.databind.node.ObjectNode offer =
                objectMapper
                        .createObjectNode()
                        .put("originalServiceId", 1)
                        .put("competitorName", "Comparable provider")
                        .put("competitorPrice", 75)
                        .put("period", "MONTHLY")
                        .put("currency", "EUR")
                        .put("asOf", LocalDate.now().toString())
                        .put("sourceUrl", "https://example.test/pricing");
        switch (condition) {
            case "unknown-id" -> offer.put("originalServiceId", 999);
            case "wrong-period" -> offer.put("period", "YEARLY");
            case "blank-name" -> offer.put("competitorName", " ");
            case "long-name" -> offer.put("competitorName", "x".repeat(101));
            case "same-price" -> offer.put("competitorPrice", 100);
            default -> {}
        }
        com.fasterxml.jackson.databind.node.ArrayNode offers =
                objectMapper.createArrayNode().add(offer);
        if (condition.equals("duplicate-id") || condition.equals("too-many"))
            offers.add(offer.deepCopy());
        if (condition.equals("too-many")) offers.add(offer.deepCopy());
        String response =
                objectMapper.writeValueAsString(condition.equals("not-array") ? offer : offers);
        when(aiProvider.sendPrompt(startsWith("Review these"), anyString()))
                .thenReturn(Mono.just(response));
        InsightService.GenerationResult result = service.generateInsightsDetailed(1L);
        assertThat(result.insights())
                .filteredOn(i -> i.getTitle().equals("Recurring Expenses Summary"))
                .hasSize(1);
        List<InsightResponse> alternatives =
                result.insights().stream()
                        .filter(i -> i.getTitle().startsWith("Alternative to review"))
                        .toList();
        if (condition.equals("valid")) {
            assertThat(alternatives)
                    .singleElement()
                    .satisfies(
                            i ->
                                    assertThat(i.getDescription())
                                            .contains("25 EUR", "Comparable provider"));
            assertThat(result.unavailableSources()).doesNotContain(InsightType.RECURRING_BILLING);
        } else {
            assertThat(alternatives).isEmpty();
            if (!condition.equals("same-price"))
                assertThat(result.unavailableSources()).contains(InsightType.RECURRING_BILLING);
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"empty", "blank", "invalid", "json-fence", "plain-fence"})
    void modelFormattingEitherParsesAnExplicitEstimateOrPreservesSourceUnavailability(
            String format) {
        String valid = "{\"baseRate\":20,\"topRate\":40,\"standardDeduction\":1000" + provenance();
        String response =
                switch (format) {
                    case "blank" -> "   ";
                    case "invalid" -> "{not-json}";
                    case "json-fence" -> "```json\n" + valid + "\n```";
                    case "plain-fence" -> "```\n" + valid + "\n```";
                    default -> "";
                };
        when(aiProvider.sendPrompt(startsWith("You are a tax"), anyString()))
                .thenReturn(format.equals("empty") ? Mono.empty() : Mono.just(response));
        InsightService.GenerationResult result = service.generateInsightsDetailed(1L);
        if (format.endsWith("fence"))
            assertThat(result.insights()).anyMatch(i -> i.getType() == InsightType.TAX_OBLIGATION);
        else {
            assertThat(result.insights()).noneMatch(i -> i.getType() == InsightType.TAX_OBLIGATION);
            assertThat(result.unavailableSources()).contains(InsightType.TAX_OBLIGATION);
        }
    }

    @ParameterizedTest
    @CsvSource({
        "DAILY,3000",
        "WEEKLY,433",
        "BIWEEKLY,217",
        "MONTHLY,100",
        "QUARTERLY,33.33",
        "YEARLY,8.33"
    })
    void recurringCostUsesItsBillingFrequencyBeforeComparingMonthlyOffers(
            RecurringFrequency frequency, String monthly) {
        RecurringTransaction recurring = recurring(1L, "EUR");
        recurring.setFrequency(frequency);
        when(recurringTransactionRepository.findByUserIdAndIsActive(1L))
                .thenReturn(List.of(recurring));
        assertThat(service.generateInsights(1L))
                .filteredOn(i -> i.getTitle().equals("Recurring Expenses Summary"))
                .singleElement()
                .satisfies(i -> assertThat(i.getDescription()).contains(monthly + " EUR/month"));
    }
}
