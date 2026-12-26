package org.openfinance.service.ai;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.Spy;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.AIDto;
import org.openfinance.dto.AccountResponse;
import org.openfinance.dto.BudgetProgressResponse;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.Budget;
import org.openfinance.entity.Category;
import org.openfinance.entity.Liability;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.BudgetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.service.AccountService;
import org.openfinance.service.BudgetService;
import org.openfinance.service.DashboardService;
import org.openfinance.service.DefaultCurrencyProvider;
import org.openfinance.service.ExchangeRateService;
import org.openfinance.service.LiabilityService;
import org.openfinance.service.NetWorthService;
import org.openfinance.service.TransactionEditService;
import org.openfinance.service.TransactionService;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.context.support.ResourceBundleMessageSource;
import org.springframework.test.util.ReflectionTestUtils;
import reactor.core.publisher.Mono;

@ExtendWith(MockitoExtension.class)
class FinancialContextBuilderTest {
    @Mock AccountService accountService;
    @Mock CategoryRepository categoryRepository;
    @Mock TransactionRepository transactionRepository;
    @Mock TransactionSplitRepository transactionSplitRepository;
    @Mock AssetRepository assetRepository;
    @Mock LiabilityRepository liabilityRepository;
    @Mock LiabilityService liabilityService;
    @Mock FinancialReportsLedger reports;
    @Mock TransactionLedgerSearch transactionSearch;
    @Mock TransactionService transactions;
    @Mock BudgetRepository budgetRepository;
    @Mock NetWorthService netWorthService;
    @Mock ExchangeRateService exchangeRateService;
    @Mock DefaultCurrencyProvider defaultCurrencyProvider;
    @Mock BudgetService budgetService;
    @Mock DashboardService dashboardService;
    @Spy ObjectMapper objectMapper = new ObjectMapper();
    @Spy ResourceBundleMessageSource messageSource = messages();
    @InjectMocks FinancialContextBuilder builder;

    private static ResourceBundleMessageSource messages() {
        ResourceBundleMessageSource source = new ResourceBundleMessageSource();
        source.setBasename("i18n/messages");
        source.setDefaultEncoding("UTF-8");
        source.setFallbackToSystemLocale(false);
        return source;
    }

    @Test
    void discussionRetrievesNamedPayeeTotalsBeyondTheRecentTransactionSample() {
        LocalDate today = LocalDate.now();
        LedgerQuery query =
                new LedgerQuery(
                        LedgerQuery.Section.SPENDING,
                        today.withDayOfMonth(1).minusMonths(1),
                        today.withDayOfMonth(1).minusDays(1),
                        "Corner Market");
        Transaction first = tx("7.19", "EUR", TransactionType.EXPENSE);
        Transaction second = tx("10", "USD", TransactionType.EXPENSE);
        Transaction deleted = tx("100", "EUR", TransactionType.EXPENSE);
        deleted.setIsDeleted(true);
        for (Transaction t : List.of(first, second, deleted)) t.setPayee("Corner Market");
        when(transactionRepository.findByUserIdAndDateBetween(1L, query.start(), query.end()))
                .thenReturn(List.of(first, second, deleted));
        ConversationLedger ledger = builder.forChat(1L, Locale.ENGLISH, query, "", true);
        assertThat(ledger.records())
                .contains(
                        "Expenses paid to payee — \"Corner Market\": 12.19 EUR ("
                                + query.start()
                                + " / "
                                + query.end());
    }

    @BeforeEach
    void setup() {
        lenient()
                .when(transactionSearch.search(anyLong(), any(), any()))
                .thenAnswer(
                        inv ->
                                new TransactionLedgerSearch(
                                                transactions, objectMapper, messageSource)
                                        .search(
                                                inv.getArgument(0),
                                                inv.getArgument(1),
                                                inv.getArgument(2)));
        lenient()
                .when(transactions.searchTransactions(anyLong(), any(), any()))
                .thenReturn(org.springframework.data.domain.Page.empty());
        lenient().when(liabilityService.currentDebt(any())).thenCallRealMethod();
        lenient().when(defaultCurrencyProvider.resolveForUser(1L)).thenReturn("EUR");
        lenient()
                .when(defaultCurrencyProvider.resolve(anyString()))
                .thenAnswer(i -> i.getArgument(0));
        lenient()
                .when(netWorthService.calculateTotalAssets(1L, "EUR"))
                .thenReturn(new BigDecimal("3600"));
        lenient()
                .when(netWorthService.calculateTotalLiabilities(1L, "EUR"))
                .thenReturn(BigDecimal.ZERO);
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
                .when(
                        exchangeRateService.convert(
                                any(), anyString(), eq("EUR"), any(LocalDate.class)))
                .thenAnswer(
                        i ->
                                ((BigDecimal) i.getArgument(0))
                                        .multiply(
                                                "USD".equals(i.getArgument(1))
                                                        ? new BigDecimal("0.5")
                                                        : BigDecimal.ONE));
    }

    @Test
    void usesDatedCashFlowButCurrentBalanceConversionAndExcludesTransfersAndDeletedTransactions() {
        when(accountService.getAccountsByUserId(1L))
                .thenReturn(
                        List.of(
                                AccountResponse.builder()
                                        .baseCurrency("EUR")
                                        .id(1L)
                                        .name("Euro")
                                        .balance(new BigDecimal("2880"))
                                        .currency("EUR")
                                        .build(),
                                AccountResponse.builder()
                                        .baseCurrency("EUR")
                                        .id(2L)
                                        .name("Dollar")
                                        .isConverted(true)
                                        .balanceInBaseCurrency(new BigDecimal("720"))
                                        .balance(new BigDecimal("900"))
                                        .currency("USD")
                                        .build()));
        Transaction transfer = tx("500", "EUR", TransactionType.EXPENSE);
        transfer.setTransferId("internal");
        Transaction deleted = tx("99", "EUR", TransactionType.EXPENSE);
        deleted.setIsDeleted(true);
        when(transactionRepository.findByUserIdAndDateBetween(
                        1L, LocalDate.now().withDayOfMonth(1), LocalDate.now()))
                .thenReturn(
                        List.of(
                                tx("2000", "EUR", TransactionType.INCOME),
                                tx("100", "USD", TransactionType.EXPENSE),
                                tx("120", "EUR", TransactionType.EXPENSE),
                                transfer,
                                deleted));
        Map<String, FinancialFact> facts = facts(builder.buildMinimalContext(1L, Locale.ENGLISH));
        assertThat(facts.get("accounts.total").amount()).isEqualTo("3600.00");
        assertThat(facts.get("cashflow.expenses").amount()).isEqualTo("170.00");
        assertThat(facts.get("cashflow.surplus").amount()).isEqualTo("1830.00");
        verify(exchangeRateService).convert(new BigDecimal("100"), "USD", "EUR", LocalDate.now());
        verifyNoInteractions(budgetService);
    }

    @Test
    void includesCanonicalBudgetProgressWithCurrencyAndPeriod() {
        when(budgetRepository.findActiveByUserIdAndDate(1L, LocalDate.now()))
                .thenReturn(List.of(Budget.builder().id(8L).build()));
        when(budgetService.calculateBudgetProgress(8L, 1L))
                .thenReturn(
                        BudgetProgressResponse.builder()
                                .categoryName("Food")
                                .budgeted(new BigDecimal("100"))
                                .spent(new BigDecimal("170"))
                                .remaining(new BigDecimal("-70"))
                                .currency("EUR")
                                .startDate(LocalDate.now().withDayOfMonth(1))
                                .endDate(LocalDate.now())
                                .build());
        Map<String, FinancialFact> facts = facts(builder.buildContext(1L, Locale.ENGLISH));
        assertThat(facts.get("budget.8.limit").amount()).isEqualTo("100.00");
        assertThat(facts.get("budget.8.spent").amount()).isEqualTo("170.00");
        assertThat(facts.get("budget.8.remaining").amount()).isEqualTo("-70.00");
        assertThat(facts.get("budget.8.limit").currency()).isEqualTo("EUR");
        assertThat(facts.get("budget.8.limit").period()).contains(LocalDate.now().toString());
    }

    @Test
    void missingFxCannotBecomeAnUnconvertedCashFlowFact() {
        when(transactionRepository.findByUserIdAndDateBetween(
                        1L, LocalDate.now().withDayOfMonth(1), LocalDate.now()))
                .thenReturn(List.of(tx("100", "USD", TransactionType.EXPENSE)));
        when(exchangeRateService.convert(any(), eq("USD"), eq("EUR"), any(LocalDate.class)))
                .thenThrow(new IllegalStateException("missing FX"));
        String context = builder.buildMinimalContext(1L, Locale.ENGLISH);
        assertThat(facts(context)).doesNotContainKey("cashflow.expenses");
        assertThat(context).contains("cash flow unavailable");
    }

    @Test
    void honoursLocaleAndExcludesPlannedHoldings() {
        when(assetRepository.findCurrentHoldingsByUserId(1L))
                .thenReturn(
                        List.of(
                                Asset.builder()
                                        .id(9L)
                                        .acquisitionType(AcquisitionType.PLANNED)
                                        .build()));
        LocaleContextHolder.setLocale(Locale.FRENCH);
        try {
            Map<String, FinancialFact> facts = facts(builder.buildContext(1L));
            assertThat(facts.get("net_worth").label()).isEqualTo("Patrimoine net");
            assertThat(facts).doesNotContainKey("asset.9");
        } finally {
            LocaleContextHolder.resetLocaleContext();
        }
    }

    @Test
    void retrievesTheRequestedHistoricalCategoryIncludingChildrenAndDatedFx() {
        Category parent = Category.builder().id(40L).name("Food").build();
        Category child = Category.builder().id(41L).parentId(40L).name("Groceries").build();
        when(categoryRepository.findByUserId(1L)).thenReturn(List.of(parent, child));
        Transaction groceries = tx("100", "EUR", TransactionType.EXPENSE);
        groceries.setCategoryId(41L);
        Transaction converted = tx("70", "USD", TransactionType.EXPENSE);
        converted.setCategoryId(41L);
        Transaction unrelated = tx("500", "EUR", TransactionType.EXPENSE);
        unrelated.setCategoryId(42L);
        Transaction removed = tx("1000", "EUR", TransactionType.EXPENSE);
        removed.setCategoryId(41L);
        removed.setIsDeleted(true);
        when(transactionRepository.findByUserIdAndDateBetween(
                        1L, LocalDate.of(2025, 9, 1), LocalDate.of(2025, 9, 30)))
                .thenReturn(List.of(groceries, converted, unrelated, removed));
        assertThat(historical("Food"))
                .contains("Category expenses — \"Food\": 135.00 EUR (2025-09-01 / 2025-09-30)");
    }

    @Test
    void categoryIncomeDoesNotUseExpenseTotals() {
        Category salary = Category.builder().id(51L).name("Salary").build();

        when(categoryRepository.findByUserId(1L)).thenReturn(List.of(salary));
        Transaction income = tx("2500", "EUR", TransactionType.INCOME);
        income.setCategoryId(51L);
        Transaction other = tx("500", "EUR", TransactionType.INCOME);
        other.setCategoryId(52L);
        when(transactionRepository.findByUserIdAndDateBetween(
                        1L, LocalDate.of(2025, 9, 1), LocalDate.of(2025, 9, 30)))
                .thenReturn(List.of(income, other));
        assertThat(historical("Salary")).contains("Category income — \"Salary\": 2500.00 EUR");
    }

    @Test
    void allocatesSplitsBeforeCategoryFilteringAndConvertsAtTheTransactionDate() {
        Category groceries = Category.builder().id(41L).name("Groceries").build();

        Category utilities = Category.builder().id(42L).name("Utilities").build();

        when(categoryRepository.findByUserId(1L)).thenReturn(List.of(groceries, utilities));
        Transaction ordinary = tx("72.35", "EUR", TransactionType.EXPENSE);
        ordinary.setId(10L);
        ordinary.setCategoryId(41L);
        Transaction split = tx("100", "USD", TransactionType.EXPENSE);
        split.setId(11L);
        split.setCategoryId(41L);
        split.setDate(LocalDate.of(2025, 9, 15));
        when(transactionRepository.findByUserIdAndDateBetween(
                        1L, LocalDate.of(2025, 9, 1), LocalDate.of(2025, 9, 30)))
                .thenReturn(List.of(ordinary, split));
        lenient()
                .when(transactionSplitRepository.findByTransactionIdIn(List.of(10L, 11L)))
                .thenReturn(
                        List.of(
                                TransactionSplit.builder()
                                        .transactionId(11L)
                                        .categoryId(41L)
                                        .amount(new BigDecimal("60"))
                                        .build(),
                                TransactionSplit.builder()
                                        .transactionId(11L)
                                        .categoryId(42L)
                                        .amount(new BigDecimal("40"))
                                        .build()));
        assertThat(historical("Groceries"))
                .contains("Category expenses — \"Groceries\": 102.35 EUR");
        assertThat(historical("Utilities"))
                .contains("Category expenses — \"Utilities\": 20.00 EUR");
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

    private String historical(String subject) {
        LedgerQuery query =
                new LedgerQuery(
                        LedgerQuery.Section.SPENDING,
                        LocalDate.of(2025, 9, 1),
                        LocalDate.of(2025, 9, 30),
                        subject);
        return builder.forChat(1L, Locale.ENGLISH, query, "", true).records();
    }

    @Test
    void retainsCryptoAndThreeDecimalFiatFactPrecision() {
        when(defaultCurrencyProvider.resolveForUser(1L)).thenReturn("BTC");
        when(accountService.getAccountsByUserId(1L))
                .thenReturn(
                        List.of(
                                AccountResponse.builder()
                                        .baseCurrency("BTC")
                                        .id(1L)
                                        .name("Bitcoin")
                                        .currency("BTC")
                                        .balance(new BigDecimal("0.07636913001"))
                                        .build(),
                                AccountResponse.builder()
                                        .baseCurrency("BTC")
                                        .id(2L)
                                        .name("Dinar")
                                        .currency("KWD")
                                        .balance(new BigDecimal("1.234"))
                                        .build()));
        Map<String, FinancialFact> result = facts(builder.buildContext(1L, Locale.ENGLISH));
        assertThat(result.get("account.1").amount()).isEqualTo("0.07636913001");
        assertThat(result.get("account.2").amount()).isEqualTo("1.234");
    }

    @Test
    void ranksSignedAccountCardValuesIncludingTiesAndNeverRanksMissingConversions() {
        AccountResponse local =
                AccountResponse.builder()
                        .id(1L)
                        .name("Local")
                        .currency("EUR")
                        .baseCurrency("EUR")
                        .balance(new BigDecimal("-15"))
                        .build();
        AccountResponse foreign =
                AccountResponse.builder()
                        .id(2L)
                        .name("Foreign")
                        .currency("XOF")
                        .baseCurrency("EUR")
                        .balance(new BigDecimal("-9840"))
                        .balanceInBaseCurrency(new BigDecimal("-15.000"))
                        .isConverted(true)
                        .build();
        AccountResponse overdraft =
                AccountResponse.builder()
                        .id(3L)
                        .name("Overdraft")
                        .currency("EUR")
                        .baseCurrency("EUR")
                        .balance(new BigDecimal("-16"))
                        .build();
        when(accountService.getAccountsByUserId(1L)).thenReturn(List.of(overdraft, foreign, local));
        LedgerQuery accounts = new LedgerQuery(LedgerQuery.Section.ACCOUNTS, null, null, null);
        String records =
                builder.forChat(
                                1L,
                                Locale.ENGLISH,
                                accounts,
                                builder.buildMinimalContext(1L, Locale.ENGLISH),
                                false)
                        .records();
        assertThat(records)
                .contains(
                        "Highest balance", "Lowest balance", "-9840 XOF = -15.00 EUR", "Overdraft");
        foreign.setIsConverted(false);
        foreign.setBalanceInBaseCurrency(foreign.getBalance());
        String partial = builder.buildMinimalContext(1L, Locale.ENGLISH);
        assertThat(facts(partial)).doesNotContainKey("accounts.total");
        assertThat(builder.forChat(1L, Locale.ENGLISH, accounts, partial, false).records())
                .contains("conversion unavailable")
                .doesNotContain("Highest balance", "Lowest balance");
    }

    private Map<String, FinancialFact> facts(String context) {
        return context.lines()
                .filter(s -> s.startsWith("[FACT] "))
                .map(
                        s -> {
                            try {
                                return objectMapper.readValue(s.substring(7), FinancialFact.class);
                            } catch (Exception ex) {
                                throw new AssertionError(ex);
                            }
                        })
                .collect(Collectors.toMap(FinancialFact::id, Function.identity()));
    }

    @Test
    void detailedContextIncludesDatedTransactionsAndOwnedHoldingsInTheirOriginalCurrencies() {
        Transaction expense = tx("0.123456789", "BTC", TransactionType.EXPENSE);
        expense.setId(31L);
        expense.setDescription("Crypto purchase");
        Transaction income = tx("200", "EUR", TransactionType.INCOME);
        income.setId(32L);
        Transaction transfer = tx("40", "EUR", TransactionType.TRANSFER);
        transfer.setId(33L);
        List<TransactionResponse> page =
                List.of(expense, income, transfer).stream()
                        .map(
                                t ->
                                        TransactionResponse.builder()
                                                .id(t.getId())
                                                .date(t.getDate())
                                                .amount(t.getAmount())
                                                .currency(t.getCurrency())
                                                .type(t.getType())
                                                .description(t.getDescription())
                                                .build())
                        .toList();
        when(transactions.searchTransactions(eq(1L), any(), any()))
                .thenReturn(new org.springframework.data.domain.PageImpl<>(page));
        Asset asset =
                Asset.builder()
                        .id(41L)
                        .name("Fractional holding")
                        .currency("USD")
                        .quantity(new BigDecimal("1.25"))
                        .currentPrice(new BigDecimal("10.01"))
                        .acquisitionType(AcquisitionType.PURCHASE)
                        .build();
        when(assetRepository.findCurrentHoldingsByUserId(1L)).thenReturn(List.of(asset));
        Liability debt = new Liability();
        debt.setId(51L);
        debt.setName("Mortgage");
        debt.setCurrency("GBP");
        debt.setCurrentBalance("1234.56789");
        when(liabilityRepository.findByUserIdOrderByCreatedAtDesc(1L)).thenReturn(List.of(debt));
        Map<String, FinancialFact> details = facts(builder.buildContext(1L, Locale.ENGLISH));
        assertThat(details.get("transaction.31").amount()).isEqualTo("0.123456789");
        assertThat(details.get("transaction.31").currency()).isEqualTo("BTC");
        assertThat(details.get("transaction.32").label()).isEqualTo("Income");
        assertThat(details.get("transaction.33").label()).isEqualTo("Transfer");
        assertThat(details.get("asset.41").amount()).isEqualTo("12.5125");
        assertThat(details.get("liability.51").amount()).isEqualTo("1234.56789");
        assertThat(details.get("liability.51").currency()).isEqualTo("GBP");
    }

    @Test
    void monthlyPaymentsReachTheWriterAfterSeveralBroadLookups() {
        List<Asset> assets = new ArrayList<>();
        for (long i = 1; i <= 32; i++) {
            assets.add(
                    Asset.builder()
                            .id(i)
                            .name("Portfolio holding " + i)
                            .currency("EUR")
                            .quantity(BigDecimal.ONE)
                            .currentPrice(BigDecimal.TEN)
                            .build());
        }
        when(assetRepository.findCurrentHoldingsByUserId(1L)).thenReturn(assets);
        Liability mortgage = new Liability();
        mortgage.setId(42L);
        mortgage.setName("Deferred home loan");
        mortgage.setCurrency("EUR");
        mortgage.setCurrentBalance("80000");
        mortgage.setMinimumPayment("600.00");
        mortgage.setAmortizationStartDate(LocalDate.now().plusMonths(3));
        when(liabilityRepository.findByUserIdOrderByCreatedAtDesc(1L))
                .thenReturn(List.of(mortgage));
        when(liabilityService.effectiveMonthlyPayment(mortgage))
                .thenReturn(new BigDecimal("225.00"));

        AIProvider provider = mock(AIProvider.class);
        when(provider.inputTokenBudget()).thenReturn(6144);
        when(provider.chatTextTokens(anyString())).thenCallRealMethod();
        when(provider.supportsToolChat()).thenReturn(true);
        List<AgentTools.Call> calls =
                List.of(
                        new AgentTools.Call("1", "overview", "{}"),
                        new AgentTools.Call("2", "spending", "{}"),
                        new AgentTools.Call("3", "holdings", "{}"),
                        new AgentTools.Call("4", "accounts", "{}"));
        when(provider.toolChat(any(), anyList(), anyInt()))
                .thenReturn(Mono.just(new AgentTools.Step(calls, List.of())));
        when(provider.chat(any()))
                .thenAnswer(
                        inv -> {
                            ChatInput input = inv.getArgument(0);
                            assertThat(input.instructions()).contains("omitted");
                            assertThat(input.instructions().lines())
                                    .anyMatch(
                                            line ->
                                                    line.contains("Deferred home loan")
                                                            && line.contains("225.00")
                                                            && line.contains("600.00")
                                                            && line.contains(
                                                                    mortgage.getAmortizationStartDate()
                                                                            .toString()));
                            return Mono.just("Model reply");
                        });
        AIContextBudget budget = new AIContextBudget(provider, objectMapper);
        AIRequestLimits limits = new AIRequestLimits();
        LedgerChatAgent agent =
                new LedgerChatAgent(
                        provider,
                        budget,
                        builder,
                        objectMapper,
                        limits,
                        mock(TransactionEditService.class),
                        mock(AttachmentReader.class));
        ReflectionTestUtils.setField(agent, "maxToolCalls", calls.size());
        agent.answer(
                1L,
                AIDto.ChatRequest.builder()
                        .includeFullContext(true)
                        .question("What could I afford?")
                        .build(),
                Locale.ENGLISH,
                messageSource.getMessage("ai.chat.instructions", null, Locale.ENGLISH),
                List.of(),
                10,
                limits.deadline());
        verify(provider).chat(any());
    }

    @Test
    void distinguishesRepaidDebtFromAnUnknownMonthlyPayment() {
        Liability repaid = new Liability();
        repaid.setId(11L);
        repaid.setName("Repaid");
        repaid.setCurrentBalance("0");
        repaid.setCurrency("USD");
        Liability incomplete = new Liability();
        incomplete.setId(12L);
        incomplete.setName("Incomplete terms");
        incomplete.setCurrentBalance("4000");
        incomplete.setMinimumPayment("0");
        incomplete.setCurrency("USD");
        when(liabilityRepository.findByUserIdOrderByCreatedAtDesc(1L))
                .thenReturn(List.of(repaid, incomplete));
        when(liabilityService.effectiveMonthlyPayment(repaid)).thenReturn(BigDecimal.ZERO);
        when(liabilityService.effectiveMonthlyPayment(incomplete)).thenReturn(null);
        Map<String, FinancialFact> details = facts(builder.buildContext(1L, Locale.FRENCH));
        FinancialFact paid = details.get("liability.11.monthlyPayment");
        assertThat(paid.amount()).isEqualTo("0.00");
        assertThat(paid.currency()).isEqualTo("USD");
        assertThat(paid.label()).isEqualTo("Mensualité actuelle (assurance comprise)");
        assertThat(details)
                .containsKey("liability.12")
                .doesNotContainKeys(
                        "liability.11.minimumPayment",
                        "liability.12.monthlyPayment",
                        "liability.12.minimumPayment");
        assertThat(facts(builder.buildMinimalContext(1L, Locale.FRENCH)))
                .doesNotContainKeys("liability.11.monthlyPayment", "liability.12");
        LedgerQuery holdings = new LedgerQuery(LedgerQuery.Section.HOLDINGS, null, null, null);
        Map<Long, JsonNode> payments =
                builder.lookup(1L, Locale.FRENCH, holdings, true).entries().stream()
                        .filter(row -> "monthlyDebtPayment".equals(row.path("record").asText()))
                        .collect(
                                Collectors.toMap(
                                        row -> row.path("liabilityId").asLong(),
                                        Function.identity()));
        assertThat(
                        new BigDecimal(
                                payments.get(11L).get("currentMonthlyIncludingInsurance").asText()))
                .isEqualByComparingTo("0");
        assertThat(payments.get(12L).get("currentMonthlyIncludingInsurance").isNull()).isTrue();
        assertThat(builder.lookup(1L, Locale.FRENCH, holdings, false).entries()).isEmpty();
    }

    @Test
    void historicalCashFlowKeepsIncomeExpensesAndNetDistinct() {
        when(transactionRepository.findByUserIdAndDateBetween(
                        1L, LocalDate.of(2025, 9, 1), LocalDate.of(2025, 9, 30)))
                .thenReturn(
                        List.of(
                                tx("200", "EUR", TransactionType.INCOME),
                                tx("70", "USD", TransactionType.EXPENSE)));
        assertThat(historical(null))
                .contains("200.00 EUR", "35.00 EUR", "165.00 EUR", "2025-09-01 / 2025-09-30");
    }

    @Test
    void failedBudgetProgressIsMarkedUnavailableWithoutLosingOtherFacts() {
        when(budgetRepository.findActiveByUserIdAndDate(1L, LocalDate.now()))
                .thenReturn(List.of(Budget.builder().id(99L).build()));
        when(budgetService.calculateBudgetProgress(99L, 1L))
                .thenThrow(new IllegalStateException("Missing rate"));
        String context = builder.buildContext(1L, Locale.ENGLISH);
        assertThat(context).contains("Budget 99 progress unavailable.");
        assertThat(facts(context)).containsKey("net_worth").doesNotContainKey("budget.99.spent");
    }
}
