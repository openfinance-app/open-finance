package org.openfinance.controller;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.*;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.lenient;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.*;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.config.TestDatabaseConfig;
import org.openfinance.dto.AIDto;
import org.openfinance.dto.AccountRequest;
import org.openfinance.dto.BudgetRequest;
import org.openfinance.dto.LiabilityRequest;
import org.openfinance.dto.LoginRequest;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.dto.UserRegistrationRequest;
import org.openfinance.entity.AIConversation;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BudgetPeriod;
import org.openfinance.entity.Currency;
import org.openfinance.entity.LiabilityType;
import org.openfinance.entity.TransactionType;
import org.openfinance.entity.User;
import org.openfinance.repository.AIConversationRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.service.DefaultCurrencyProvider;
import org.openfinance.service.OperationHistoryService;
import org.openfinance.service.UserService;
import org.openfinance.service.ai.AIProvider;
import org.openfinance.service.ai.ChatInput;
import org.openfinance.util.DatabaseCleanupService;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import reactor.core.publisher.Mono;

/**
 * Integration tests for AIController endpoints.
 *
 * <p>Tests REST endpoints for AI Assistant functionality with real HTTP requests, authentication,
 * and database interactions. AIProvider is mocked to avoid external API dependency.
 *
 * <p><strong>Test Coverage:</strong>
 *
 * <ul>
 *   <li>POST /api/v1/ai/chat - Request validation (encryption key, question validation,
 *       authentication)
 *   <li>GET /api/v1/ai/conversations - List conversations
 *   <li>GET /api/v1/ai/conversations/{id} - Get conversation details
 *   <li>DELETE /api/v1/ai/conversations/{id} - Delete conversation
 * </ul>
 *
 * <p><strong>Note:</strong> The chat endpoint (POST /api/v1/ai/chat) is now synchronous. Business
 * logic for chat, streaming (POST /api/v1/ai/chat/stream SSE), and health check (GET
 * /api/v1/ai/health) is tested at the unit level in AIServiceTest. Conversation CRUD endpoints
 * (List, Get, Delete) are fully tested here.
 *
 * @since Sprint 11 - AI Assistant Integration
 * @see org.openfinance.service.AIServiceTest
 */
@SpringBootTest
@AutoConfigureMockMvc
@Import(TestDatabaseConfig.class)
@ActiveProfiles("test")
@DisplayName("AIController Integration Tests")
class AIControllerIntegrationTest {

    @MockBean private OperationHistoryService operationHistoryService;

    @Autowired private MockMvc mockMvc;

    @Autowired private ObjectMapper objectMapper;

    @Autowired private UserService userService;
    @Autowired private DefaultCurrencyProvider defaultCurrencyProvider;

    @Autowired private UserRepository userRepository;
    @Autowired private CurrencyRepository currencies;

    @Autowired private AIConversationRepository conversationRepository;

    @Autowired private org.openfinance.repository.InsightRepository savedInsights;
    @Autowired private org.openfinance.security.EncryptionKeyCache encryptionKeys;

    @Autowired private JdbcTemplate jdbcTemplate;

    @Autowired private DatabaseCleanupService databaseCleanupService;

    @MockBean private AIProvider aiProvider;

    private String token;
    private String encKey;
    private User user;

    @BeforeEach
    void setUp() throws Exception {
        // Clean up test data
        databaseCleanupService.execute();

        // Register test user
        UserRegistrationRequest reg =
                UserRegistrationRequest.builder()
                        .username("alice")
                        .email("alice@example.com")
                        .password("Password123!")
                        .masterPassword("Master123!")
                        .skipSeeding(true)
                        .build();
        userService.registerUser(reg);

        // Login and get JWT token
        LoginRequest login =
                LoginRequest.builder()
                        .username("alice")
                        .password("Password123!")
                        .masterPassword("Master123!")
                        .build();

        String resp =
                mockMvc.perform(
                                post("/api/v1/auth/login")
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(objectMapper.writeValueAsString(login)))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();

        token = objectMapper.readTree(resp).get("token").asText();
        encKey = objectMapper.readTree(resp).get("encryptionKey").asText();

        user =
                userRepository
                        .findByUsername("alice")
                        .orElseThrow(() -> new RuntimeException("User not found"));

        // Setup default AI provider mock (lenient for tests that don't use it)
        lenient().when(aiProvider.inputTokenBudget()).thenReturn(6144);
        lenient().when(aiProvider.isAvailable()).thenReturn(Mono.just(true));
        lenient()
                .when(aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenReturn(
                        Mono.just(
                                "{\"focus\":\"overview\",\"period\":\"current\",\"subject\":\"\"}"));
        lenient().when(aiProvider.getProviderName()).thenReturn("MockProvider");
    }

    @AfterEach
    void tearDown() {
        databaseCleanupService.execute();
    }

    @Nested
    @DisplayName("POST /api/v1/ai/chat Tests")
    class ChatTests {
        private long createLedgerAccount(String name, AccountType type, int initial, String c)
                throws Exception {
            return postJson(
                            "accounts",
                            AccountRequest.builder()
                                    .name(name)
                                    .type(type)
                                    .currency(c)
                                    .initialBalance(BigDecimal.valueOf(initial))
                                    .build(),
                            201)
                    .get("id")
                    .asLong();
        }

        private JsonNode callLedgerTool(String tool, Map<String, Object> args) throws Exception {
            JsonNode result =
                    postJson("mcp", rpc("tools/call", Map.of("name", tool, "arguments", args)), 200)
                            .get("result");
            assertThat(result.path("isError").asBoolean()).as(tool).isFalse();
            return result;
        }

        @Test
        void transferSearchReturnsBothAccountsAndPagesThroughPartialMatches() throws Exception {
            String c = defaultCurrencyProvider.resolveForUser(user.getId());
            long a = createLedgerAccount("Wallet A", AccountType.CHECKING, 100, c);
            long b = createLedgerAccount("Wallet B", AccountType.SAVINGS, 0, c);
            postJson(
                    "transactions/transfer",
                    TransactionRequest.builder()
                            .accountId(a)
                            .toAccountId(b)
                            .type(TransactionType.TRANSFER)
                            .amount(new BigDecimal("17"))
                            .date(LocalDate.now())
                            .description("Moving funds")
                            .notes("audit-transfer-note")
                            .currency(c)
                            .build(),
                    201);
            JsonNode result = callLedgerTool("transactions", Map.of());
            JsonNode facts = result.at("/structuredContent/facts");
            assertThat(facts.size()).isEqualTo(2);
            assertThat(facts.findValuesAsText("label")).containsOnly("Transfer");
            String rows = result.at("/content/0/text").asText();
            assertThat(rows)
                    .contains(
                            "Wallet A", "Wallet B", "audit-transfer-note", "incoming", "outgoing");
            assertThat(
                            callLedgerTool("spending", Map.of())
                                    .at("/structuredContent/facts")
                                    .findValuesAsText("amount"))
                    .containsOnly("0.00");
            for (int n = 0; n < 12; n++) recordTransaction(a, null, c, TransactionType.INCOME, 1);
            assertThat(
                            callLedgerTool("transactions", Map.of("subject", "Ledger fixture"))
                                    .at("/structuredContent/facts")
                                    .size())
                    .isEqualTo(10);
            JsonNode first = callLedgerTool("transactions", Map.of("subject", "Ledger", "size", 5));
            assertThat(first.at("/structuredContent/page/totalElements").asLong()).isEqualTo(12);
            assertThat(first.at("/structuredContent/page/nextPage").asInt()).isEqualTo(1);
            JsonNode last =
                    callLedgerTool(
                            "transactions", Map.of("subject", "Ledger", "page", 2, "size", 5));
            assertThat(last.at("/structuredContent/entries")).hasSize(2);
            assertThat(last.at("/structuredContent/entries").findValuesAsText("id"))
                    .doesNotContainAnyElementsOf(
                            first.at("/structuredContent/entries").findValuesAsText("id"));
            assertThat(
                            callLedgerTool(
                                            "transactions",
                                            Map.of(
                                                    "type",
                                                    "transfer",
                                                    "subject",
                                                    "audit-transfer-note"))
                                    .at("/structuredContent/entries"))
                    .hasSize(2);
        }

        @Test
        void soldAssetsAreAbsentFromCurrentHoldings() throws Exception {
            String c = defaultCurrencyProvider.resolveForUser(user.getId());
            long a = createLedgerAccount("Cash", AccountType.CHECKING, 0, c);
            long id =
                    postJson(
                                    "assets",
                                    Map.of(
                                            "name",
                                            "Audit bicycle",
                                            "type",
                                            "VEHICLE",
                                            "quantity",
                                            "1",
                                            "purchasePrice",
                                            "900",
                                            "currentPrice",
                                            "900",
                                            "currency",
                                            c,
                                            "purchaseDate",
                                            LocalDate.now().minusDays(8).toString()),
                                    201)
                            .path("id")
                            .asLong();
            postJson(
                    "assets/" + id + "/sale",
                    Map.of(
                            "operationId",
                            java.util.UUID.randomUUID().toString(),
                            "accountId",
                            a,
                            "date",
                            LocalDate.now().toString(),
                            "quantity",
                            "1",
                            "proceeds",
                            "700",
                            "fees",
                            "0"),
                    201);
            JsonNode facts = callLedgerTool("holdings", Map.of()).at("/structuredContent/facts");
            assertThat(facts)
                    .anySatisfy(
                            f -> {
                                assertThat(f.path("id").asText()).isEqualTo("assets.total");
                                assertThat(f.path("amount").asText()).isEqualTo("700.00");
                            });
            assertThat(facts.findValuesAsText("id")).doesNotContain("asset." + id);
        }

        @Test
        void linkedLiabilityReportsTheSameBalanceAsTheLiabilityPage() throws Exception {
            String c = defaultCurrencyProvider.resolveForUser(user.getId());
            long card = createLedgerAccount("Test card", AccountType.CREDIT_CARD, 0, c);
            long id =
                    postJson(
                                    "liabilities",
                                    LiabilityRequest.builder()
                                            .name("Linked card")
                                            .type(LiabilityType.CREDIT_CARD)
                                            .principal(BigDecimal.ZERO)
                                            .currentBalance(BigDecimal.ZERO)
                                            .currency(c)
                                            .representedByAccountId(card)
                                            .startDate(LocalDate.now().minusYears(1))
                                            .build(),
                                    201)
                            .path("id")
                            .asLong();
            recordTransaction(card, null, c, TransactionType.EXPENSE, 37);
            JsonNode liability =
                    objectMapper.readTree(
                            mockMvc.perform(
                                            get("/api/v1/liabilities/" + id)
                                                    .header("Authorization", "Bearer " + token)
                                                    .header("X-Encryption-Session", encKey))
                                    .andExpect(status().isOk())
                                    .andReturn()
                                    .getResponse()
                                    .getContentAsByteArray());
            assertThat(liability.path("currentBalance").decimalValue()).isEqualByComparingTo("37");
            JsonNode facts = callLedgerTool("holdings", Map.of()).at("/structuredContent/facts");
            assertThat(facts)
                    .anySatisfy(
                            f -> {
                                assertThat(f.path("id").asText()).isEqualTo("liability." + id);
                                assertThat(f.path("amount").asText()).isEqualTo("37.00");
                            });
        }

        @Test
        void catalogueReportsHistoricalScopesAndCapitalAvailability() throws Exception {
            String c = defaultCurrencyProvider.resolveForUser(user.getId());
            long a = createLedgerAccount("Available cash", AccountType.CHECKING, 40, c);
            createLedgerAccount("Retirement", AccountType.LOCKED_SAVINGS, 60, c);
            LocalDate past = LocalDate.now().withDayOfMonth(1).minusMonths(2);
            postJson(
                    "transactions",
                    TransactionRequest.builder()
                            .accountId(a)
                            .type(TransactionType.INCOME)
                            .amount(BigDecimal.TEN)
                            .date(past)
                            .description("Historical income")
                            .currency(c)
                            .build(),
                    201);
            JsonNode list = postJson("mcp", rpc("tools/list", Map.of()), 200).at("/result/tools");
            assertThat(list.size()).isEqualTo(10);
            for (JsonNode tool : list) callLedgerTool(tool.get("name").asText(), Map.of());
            JsonNode rows =
                    callLedgerTool("accounts", Map.of("subject", "Retirement"))
                            .at("/structuredContent/facts");
            assertThat(rows.findValuesAsText("entity"))
                    .contains("Retirement")
                    .doesNotContain("Available cash");
            assertThat(rows)
                    .anySatisfy(
                            f -> {
                                assertThat(f.path("id").asText()).isEqualTo("capital.locked");
                                assertThat(f.path("amount").asText()).isEqualTo("60.00");
                            });
            String history =
                    callLedgerTool(
                                    "overview",
                                    Map.of("month", java.time.YearMonth.from(past).toString()))
                            .at("/content/0/text")
                            .asText();
            assertThat(history)
                    .contains(past.toString(), "10.00 " + c)
                    .doesNotContain("Month-to-date", "Available cash", "Retirement");
            JsonNode flow =
                    callLedgerTool(
                                    "financial_history",
                                    Map.of("month", java.time.YearMonth.from(past).toString()))
                            .at("/structuredContent/entries");
            assertThat(flow)
                    .anySatisfy(
                            f -> {
                                assertThat(f.path("record").asText()).isEqualTo("cashFlow");
                                assertThat(new BigDecimal(f.path("income").asText()))
                                        .isEqualByComparingTo("10");
                            });
            JsonNode cash =
                    callLedgerTool("financial_history", Map.of("accountId", a))
                            .at("/structuredContent/entries");
            assertThat(cash.findValuesAsText("record")).contains("closingCashBalance");
        }

        @Test
        void historicalNetWorthCanBeReconstructedWithoutStoringSnapshots() throws Exception {
            LocalDate day = LocalDate.now().minusMonths(2).withDayOfMonth(15);
            String currency = defaultCurrencyProvider.resolveForUser(user.getId());
            postJson(
                    "accounts",
                    AccountRequest.builder()
                            .name("Historical opening")
                            .type(AccountType.SAVINGS)
                            .currency(currency)
                            .openingDate(day.minusDays(1))
                            .initialBalance(new BigDecimal("123"))
                            .build(),
                    201);
            int before =
                    jdbcTemplate.queryForObject(
                            "select count(*) from net_worth where user_id=?",
                            Integer.class,
                            user.getId());
            JsonNode observations =
                    callLedgerTool("financial_history", Map.of("period", day + "/" + day))
                            .at("/structuredContent/entries");
            assertThat(observations)
                    .anySatisfy(
                            row -> {
                                assertThat(row.path("record").asText()).isEqualTo("netWorth");
                                assertThat(row.path("date").asText()).isEqualTo(day.toString());
                                assertThat(row.path("reconstructed").asBoolean()).isTrue();
                                assertThat(new BigDecimal(row.path("netWorth").asText()))
                                        .isEqualByComparingTo("123");
                            });
            assertThat(
                            jdbcTemplate.queryForObject(
                                    "select count(*) from net_worth where user_id=?",
                                    Integer.class,
                                    user.getId()))
                    .isEqualTo(before);
        }

        @Test
        void propertyPortfolioReportsRentalEquityAndPortfolioFigures() throws Exception {
            String c = defaultCurrencyProvider.resolveForUser(user.getId());
            postJson(
                    "real-estate",
                    Map.of(
                            "name",
                            "Rental flat",
                            "propertyType",
                            "RESIDENTIAL",
                            "address",
                            "Test address",
                            "purchasePrice",
                            "80000",
                            "currentValue",
                            "100000",
                            "currency",
                            c,
                            "purchaseDate",
                            LocalDate.now().minusYears(2).toString(),
                            "rentalIncome",
                            "500",
                            "active",
                            true),
                    201);
            JsonNode rows =
                    callLedgerTool("property_portfolio", Map.of("subject", "flat"))
                            .at("/structuredContent/entries");
            assertThat(rows).hasSize(1);
            JsonNode flat = rows.get(0);
            assertThat(flat.get("currency").asText()).isEqualTo(c);
            assertThat(new BigDecimal(flat.get("monthlyRentalIncome").asText()))
                    .isEqualByComparingTo("500");
            assertThat(new BigDecimal(flat.get("equity").asText())).isEqualByComparingTo("100000");
            assertThat(new BigDecimal(flat.get("rentalYieldPercentage").asText()))
                    .isEqualByComparingTo("6");
            assertThat(
                            callLedgerTool("property_portfolio", Map.of())
                                    .at("/structuredContent/entries")
                                    .findValuesAsText("record"))
                    .contains("currentAllocation", "portfolioMetric");
        }

        @Test
        void spendingFiltersMerchantsByAccountAndBudgetsReturnTheirActualWindows()
                throws Exception {
            String currency = defaultCurrencyProvider.resolveForUser(user.getId());
            long checking = createLedgerAccount("Checking", AccountType.CHECKING, 200, currency);
            long savings = createLedgerAccount("Savings", AccountType.SAVINGS, 100, currency);
            long food = postJson("categories", Map.of("name", "Food"), 201).path("id").asLong();
            LocalDate today = LocalDate.now();
            LocalDate from = today.withDayOfMonth(1);
            postJson(
                    "budgets",
                    BudgetRequest.builder()
                            .categoryId(food)
                            .amount(BigDecimal.valueOf(100))
                            .currency(currency)
                            .rollover(false)
                            .period(BudgetPeriod.MONTHLY)
                            .startDate(from)
                            .endDate(from.plusMonths(1).minusDays(1))
                            .build(),
                    201);
            for (long account : List.of(checking, savings)) {
                postJson(
                        "transactions",
                        TransactionRequest.builder()
                                .accountId(account)
                                .categoryId(food)
                                .currency(currency)
                                .type(TransactionType.EXPENSE)
                                .amount(BigDecimal.valueOf(account == checking ? 15 : 29))
                                .date(today)
                                .description("Groceries")
                                .payee("Corner Market")
                                .build(),
                        201);
            }
            JsonNode scoped =
                    callLedgerTool("spending", Map.of("accountId", checking, "subject", "market"))
                            .at("/structuredContent");
            assertThat(scoped.path("facts"))
                    .anySatisfy(
                            f -> {
                                assertThat(f.path("id").asText()).isEqualTo("cashflow.expenses");
                                assertThat(f.path("amount").asText()).isEqualTo("15.00");
                            });
            JsonNode merchant = scoped.path("entries").get(0);
            assertThat(merchant.path("merchant").asText()).isEqualTo("Corner Market");
            assertThat(new BigDecimal(merchant.path("expenses").asText()))
                    .isEqualByComparingTo("15");
            JsonNode window =
                    callLedgerTool(
                                    "budgets",
                                    Map.of("month", java.time.YearMonth.from(today).toString()))
                            .at("/structuredContent/entries/0");
            assertThat(window.path("from").asText()).isEqualTo(from.toString());
            assertThat(new BigDecimal(window.path("allowance").asText()))
                    .isEqualByComparingTo("100");
            assertThat(new BigDecimal(window.path("spent").asText())).isEqualByComparingTo("44");
            assertThat(window.has("status")).isTrue();
        }

        private Map<String, Object> rpc(String method, Object params) {
            return Map.of("jsonrpc", "2.0", "id", "ledger-1", "method", method, "params", params);
        }

        @Test
        void mcpNegotiatesAndDiscoversReadOnlyTools() throws Exception {
            Map<String, Object> init =
                    Map.of(
                            "protocolVersion",
                            "2025-11-25",
                            "clientInfo",
                            Map.of("name", "test", "version", "1"),
                            "capabilities",
                            Map.of());
            JsonNode hello = postJson("mcp", rpc("initialize", init), 200);
            assertThat(hello.path("id").asText()).isEqualTo("ledger-1");
            assertThat(hello.at("/result/protocolVersion").asText()).isEqualTo("2025-11-25");
            assertThat(hello.at("/result/capabilities/tools").isObject()).isTrue();
            mockMvc.perform(
                            post("/api/v1/mcp")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(
                                            "{\"jsonrpc\":\"2.0\",\"method\":\"notifications/initialized\"}"))
                    .andExpect(status().isAccepted())
                    .andExpect(content().string(""));
            JsonNode tools = postJson("mcp", rpc("tools/list", Map.of()), 200).at("/result/tools");
            assertThat(tools).hasSize(10);
            for (JsonNode tool : tools) {
                assertThat(tool.at("/annotations/readOnlyHint").asBoolean()).isTrue();
                assertThat(tool.at("/inputSchema/additionalProperties").asBoolean()).isFalse();
                assertThat(tool.path("name").asText())
                        .isIn(
                                "overview",
                                "accounts",
                                "budgets",
                                "spending",
                                "holdings",
                                "transactions",
                                "insights",
                                "recurring_bills",
                                "financial_history",
                                "property_portfolio");
            }
            assertThat(
                            postJson(
                                            "mcp",
                                            rpc("tools/call", Map.of("name", "delete_account")),
                                            200)
                                    .at("/error/code")
                                    .asInt())
                    .isEqualTo(-32602);
            assertThat(
                            postJson(
                                            "mcp",
                                            rpc(
                                                    "tools/call",
                                                    Map.of(
                                                            "name",
                                                            "accounts",
                                                            "arguments",
                                                            Map.of("userId", 123))),
                                            200)
                                    .at("/result/isError")
                                    .asBoolean())
                    .isTrue();
            assertThat(
                            postJson(
                                            "mcp",
                                            rpc(
                                                    "tools/call",
                                                    Map.of(
                                                            "name",
                                                            "spending",
                                                            "arguments",
                                                            Map.of(
                                                                    "period",
                                                                    "2025-02-30/2025-04-01"))),
                                            200)
                                    .at("/result/isError")
                                    .asBoolean())
                    .isTrue();
        }

        @Test
        void ledgerToolsExposeCurrentMortgagePaymentAndContractualMinimum() throws Exception {
            LocalDate today = LocalDate.now();
            LocalDate amortizationStart = today.plusMonths(3).withDayOfMonth(5);
            String currency = defaultCurrencyProvider.resolveForUser(user.getId());
            JsonNode mortgage =
                    postJson(
                            "liabilities",
                            LiabilityRequest.builder()
                                    .name("Deferred mortgage")
                                    .type(LiabilityType.MORTGAGE)
                                    .currency(currency)
                                    .principal(new BigDecimal("100000"))
                                    .currentBalance(new BigDecimal("80000"))
                                    .interestRate(new BigDecimal("3"))
                                    .insurancePercentage(new BigDecimal("0.3"))
                                    .minimumPayment(new BigDecimal("600"))
                                    .startDate(today.minusYears(1))
                                    .amortizationStartDate(amortizationStart)
                                    .endDate(amortizationStart.plusYears(20))
                                    .build(),
                            201);
            assertThat(mortgage.path("effectiveMonthlyPayment").decimalValue())
                    .isEqualByComparingTo("225.00");
            String id = "liability." + mortgage.path("id").asLong();
            for (String tool : List.of("holdings", "overview")) {
                JsonNode result =
                        postJson("mcp", rpc("tools/call", Map.of("name", tool)), 200)
                                .path("result");
                assertMortgagePaymentRecords(result, id, currency, amortizationStart);
            }
            postJson(
                    "real-estate",
                    Map.of(
                            "name",
                            "Mortgaged flat",
                            "address",
                            "Test address",
                            "propertyType",
                            "RESIDENTIAL",
                            "purchasePrice",
                            "120000",
                            "currentValue",
                            "120000",
                            "currency",
                            currency,
                            "purchaseDate",
                            today.minusYears(1).toString(),
                            "mortgageId",
                            mortgage.path("id").asLong()),
                    201);
            JsonNode portfolio =
                    callLedgerTool("property_portfolio", Map.of("subject", "Mortgaged flat"));
            assertThat(portfolio.at("/structuredContent/entries"))
                    .anySatisfy(
                            row -> {
                                assertThat(row.path("record").asText())
                                        .isEqualTo("monthlyDebtPayment");
                                assertThat(row.path("liabilityId").asLong())
                                        .isEqualTo(mortgage.path("id").asLong());
                                assertThat(
                                                new BigDecimal(
                                                        row.path("currentMonthlyIncludingInsurance")
                                                                .asText()))
                                        .isEqualByComparingTo("225.00");
                                assertThat(
                                                new BigDecimal(
                                                        row.path(
                                                                        "contractualMinimumMonthlyExcludingInsurance")
                                                                .asText()))
                                        .isEqualByComparingTo("600.00");
                                assertThat(row.path("principalRepaymentStart").asText())
                                        .isEqualTo(amortizationStart.toString());
                            });
            org.mockito.Mockito.when(aiProvider.chat(any()))
                    .thenAnswer(
                            invocation -> {
                                ChatInput input = invocation.getArgument(0);
                                assertThat(input.instructions())
                                        .contains(
                                                "Current monthly payment (including insurance) — \"Deferred mortgage\" (MORTGAGE): 225.00 "
                                                        + currency,
                                                "Contractual minimum monthly payment (excluding insurance) — \"Deferred mortgage\" (MORTGAGE): 600.00 "
                                                        + currency);
                                return Mono.just(
                                        "Your current monthly payment is 225.00 " + currency + ".");
                            });
            JsonNode reply =
                    postJson(
                            "ai/chat",
                            Map.of("question", "What is my monthly mortgage payment?"),
                            200);
            assertThat(reply.path("response").asText()).contains("225.00 " + currency);
        }

        private void assertMortgagePaymentRecords(
                JsonNode result, String id, String currency, LocalDate amortizationStart) {
            assertThat(result.at("/content/0/text").asText())
                    .contains(
                            "225.00 " + currency,
                            "600.00 " + currency,
                            amortizationStart.toString());
            assertThat(result.at("/structuredContent/facts"))
                    .anySatisfy(
                            fact -> {
                                assertThat(fact.path("id").asText())
                                        .isEqualTo(id + ".monthlyPayment");
                                assertThat(fact.path("amount").asText()).isEqualTo("225.00");
                                assertThat(fact.path("currency").asText()).isEqualTo(currency);
                            })
                    .anySatisfy(
                            fact -> {
                                assertThat(fact.path("id").asText())
                                        .isEqualTo(id + ".minimumPayment");
                                assertThat(fact.path("amount").asText()).isEqualTo("600.00");
                            });
        }

        @Test
        void readsOnlySavedActiveInsightsAndRecurringExpensesForTheAuthenticatedUser()
                throws Exception {
            String currency = defaultCurrencyProvider.resolveForUser(user.getId());
            long account =
                    postJson(
                                    "accounts",
                                    AccountRequest.builder()
                                            .name("Household")
                                            .type(AccountType.CHECKING)
                                            .currency(currency)
                                            .initialBalance(BigDecimal.ZERO)
                                            .build(),
                                    201)
                            .get("id")
                            .asLong();
            LocalDate due = LocalDate.now().plusDays(10);
            for (TransactionType type : List.of(TransactionType.INCOME, TransactionType.EXPENSE)) {
                postJson(
                        "recurring-transactions",
                        org.openfinance.dto.RecurringTransactionRequest.builder()
                                .accountId(account)
                                .type(type)
                                .amount(new BigDecimal("120.00"))
                                .currency(currency)
                                .description("Example Utility")
                                .frequency(org.openfinance.entity.RecurringFrequency.YEARLY)
                                .nextOccurrence(due)
                                .build(),
                        201);
            }
            org.openfinance.security.EncryptionContext.setKey(
                    encryptionKeys.getKeyBySessionToken(encKey).orElseThrow());
            try {
                for (boolean dismissed : List.of(false, true))
                    savedInsights.saveAndFlush(
                            org.openfinance.entity.Insight.builder()
                                    .user(user)
                                    .type(org.openfinance.entity.InsightType.CASH_FLOW_WARNING)
                                    .priority(org.openfinance.entity.InsightPriority.HIGH)
                                    .dismissed(dismissed)
                                    .title(dismissed ? "Old alert" : "Bill increased")
                                    .description("Example Utility charged more.")
                                    .build());
            } finally {
                org.openfinance.security.EncryptionContext.clear();
            }
            Map<String, Object> insightCall =
                    rpc(
                            "tools/call",
                            Map.of(
                                    "name",
                                    "insights",
                                    "arguments",
                                    Map.of("subject", "increased-bill")));
            Map<String, Object> billCall =
                    rpc(
                            "tools/call",
                            Map.of(
                                    "name",
                                    "recurring_bills",
                                    "arguments",
                                    Map.of("period", due + "/" + due, "subject", "Utility")));
            JsonNode alerts =
                    postJson("mcp", insightCall, 200).at("/result/structuredContent/entries");
            assertThat(alerts).hasSize(1);
            assertThat(alerts.get(0).get("title").asText()).isEqualTo("Bill increased");
            JsonNode bills = postJson("mcp", billCall, 200).at("/result/structuredContent/entries");
            assertThat(bills).hasSize(1);
            JsonNode oldAlerts =
                    callLedgerTool("insights", Map.of("status", "dismissed"))
                            .at("/structuredContent/entries");
            assertThat(oldAlerts).hasSize(1);
            assertThat(oldAlerts.get(0).path("title").asText()).isEqualTo("Old alert");
            String nextYear = due.plusYears(1).toString();
            JsonNode schedules =
                    callLedgerTool(
                                    "recurring_bills",
                                    Map.of("type", "all", "period", nextYear + "/" + nextYear))
                            .at("/structuredContent/entries");
            assertThat(schedules).hasSize(2);
            assertThat(schedules.findValuesAsText("type"))
                    .containsExactlyInAnyOrder("INCOME", "EXPENSE");
            assertThat(schedules.get(0).at("/scheduledDates/0").asText()).isEqualTo(nextYear);
            assertThat(bills.get(0).path("nextDue").asText()).isEqualTo(due.toString());
            assertThat(bills.get(0).path("nextDueDisplay").asText())
                    .contains(
                            due.getMonth()
                                    .getDisplayName(
                                            java.time.format.TextStyle.FULL,
                                            java.util.Locale.ENGLISH));
            assertThat(new BigDecimal(bills.get(0).path("monthlyEquivalent").asText()))
                    .isEqualByComparingTo("10");
            JsonNode miss =
                    postJson(
                                    "mcp",
                                    rpc(
                                            "tools/call",
                                            Map.of(
                                                    "name",
                                                    "recurring_bills",
                                                    "arguments",
                                                    Map.of(
                                                            "subject",
                                                            "Unlisted utility provider"))),
                                    200)
                            .path("result");
            assertThat(miss.at("/structuredContent/entries")).isEmpty();
            assertThat(miss.at("/content/0/text").asText())
                    .contains("0 matching", "Available names", "Example Utility");
            assertThat(
                            postJson(
                                            "mcp",
                                            rpc(
                                                    "tools/call",
                                                    Map.of(
                                                            "name",
                                                            "recurring_bills",
                                                            "arguments",
                                                            Map.of(
                                                                    "period",
                                                                    due.plusDays(1)
                                                                            + "/"
                                                                            + due.plusDays(2)))),
                                            200)
                                    .at("/result/structuredContent/entries"))
                    .isEmpty();
            userService.registerUser(
                    UserRegistrationRequest.builder()
                            .username("bob")
                            .email("bob@example.com")
                            .password("Password123!")
                            .masterPassword("Master123!")
                            .skipSeeding(true)
                            .build());
            JsonNode other =
                    postJson(
                            "auth/login",
                            LoginRequest.builder()
                                    .username("bob")
                                    .password("Password123!")
                                    .masterPassword("Master123!")
                                    .build(),
                            200);
            for (Map<String, Object> call : List.of(insightCall, billCall))
                mockMvc.perform(
                                post("/api/v1/mcp")
                                        .header(
                                                "Authorization",
                                                "Bearer " + other.get("token").asText())
                                        .header(
                                                "X-Encryption-Session",
                                                other.get("encryptionKey").asText())
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(objectMapper.writeValueAsBytes(call)))
                        .andExpect(status().isOk())
                        .andExpect(jsonPath("$.result.structuredContent.entries").isEmpty());
        }

        @Test
        void mcpUsesOnlyTheAuthenticatedUsersDecryptedRecords() throws Exception {
            postJson(
                    "accounts",
                    AccountRequest.builder()
                            .name("Private fixture account")
                            .type(AccountType.CHECKING)
                            .currency(defaultCurrencyProvider.resolveForUser(user.getId()))
                            .initialBalance(new BigDecimal("1876.54"))
                            .build(),
                    201);
            Map<String, Object> call = rpc("tools/call", Map.of("name", "accounts"));
            JsonNode result = postJson("mcp", call, 200).path("result");
            assertThat(result.at("/structuredContent/facts"))
                    .anyMatch(
                            fact ->
                                    "Private fixture account".equals(fact.path("entity").asText())
                                            && "1876.54".equals(fact.path("amount").asText()));
            String own = result.at("/content/0/text").asText();
            assertThat(own)
                    .contains("Private fixture account", "1876.54")
                    .doesNotContain("Month-to-date");
            userService.registerUser(
                    UserRegistrationRequest.builder()
                            .username("bob")
                            .email("bob@example.com")
                            .password("Password123!")
                            .masterPassword("Master123!")
                            .skipSeeding(true)
                            .build());
            JsonNode other =
                    postJson(
                            "auth/login",
                            LoginRequest.builder()
                                    .username("bob")
                                    .password("Password123!")
                                    .masterPassword("Master123!")
                                    .build(),
                            200);
            mockMvc.perform(
                            post("/api/v1/mcp")
                                    .header(
                                            "Authorization",
                                            "Bearer " + other.get("token").asText())
                                    .header(
                                            "X-Encryption-Session",
                                            other.get("encryptionKey").asText())
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(objectMapper.writeValueAsBytes(call)))
                    .andExpect(status().isOk())
                    .andExpect(
                            jsonPath(
                                    "$.result.content[0].text",
                                    not(containsString("Private fixture account"))));
            byte[] payload = objectMapper.writeValueAsBytes(call);
            mockMvc.perform(
                            post("/api/v1/mcp")
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(payload))
                    .andExpect(status().is4xxClientError());
            mockMvc.perform(
                            post("/api/v1/mcp")
                                    .header("Authorization", "Bearer " + token)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(payload))
                    .andExpect(status().isUnauthorized());
            mockMvc.perform(
                            post("/api/v1/mcp")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey)
                                    .header("Origin", "https://untrusted.example")
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(payload))
                    .andExpect(status().isForbidden());
            mockMvc.perform(
                            get("/api/v1/mcp")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey)
                                    .accept(MediaType.TEXT_EVENT_STREAM))
                    .andExpect(status().isMethodNotAllowed());
            mockMvc.perform(
                            post("/api/v1/mcp")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey)
                                    .header("MCP-Protocol-Version", "unknown")
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(payload))
                    .andExpect(status().isBadRequest());
        }

        @Test
        void modelAuthorsEvenTheSuggestedAndRankingReplies() throws Exception {
            String answer = "A reply written by the configured model.";
            org.mockito.Mockito.when(aiProvider.chat(any())).thenReturn(Mono.just(answer));
            for (Map<String, String> request :
                    java.util.List.of(
                            Map.of("question", "Give me a spending review", "preset", "SPENDING"),
                            Map.of("question", "Help me plan", "preset", "BUDGET"),
                            Map.of("question", "What could I save?", "preset", "SAVINGS"),
                            Map.of("question", "Donne-moi une vue d’ensemble", "preset", "SUMMARY"),
                            Map.of("question", "Which account has the highest balance?"))) {
                assertThat(postJson("ai/chat", request, 200).path("response").asText())
                        .isEqualTo(answer);
            }
        }

        @ParameterizedTest
        @ValueSource(strings = {"Hi", "?"})
        void shortMessagesReachTheChatProvider(String message) throws Exception {
            org.mockito.Mockito.when(aiProvider.chat(any())).thenReturn(Mono.just("Hello!"));
            JsonNode response = postJson("ai/chat", Map.of("question", message), 200);
            assertThat(response.path("response").asText()).isEqualTo("Hello!");
        }

        @Test
        void returnsAnHttpErrorBeforeStreamingAndATerminalEventAfterStreaming() throws Exception {
            String path = "/api/v1/ai/chat/activity";
            mockMvc.perform(
                            post(path)
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey)
                                    .accept(
                                            MediaType.APPLICATION_NDJSON,
                                            MediaType.APPLICATION_JSON)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content("{\"conversation_id\":999999,\"question\":\"Hi\"}"))
                    .andExpect(status().isNotFound());
            org.mockito.Mockito.when(
                            aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                    .thenReturn(Mono.error(new IllegalStateException("provider details")));
            String frames =
                    mockMvc.perform(
                                    post(path)
                                            .header("Authorization", "Bearer " + token)
                                            .header("X-Encryption-Session", encKey)
                                            .accept(
                                                    MediaType.APPLICATION_NDJSON,
                                                    MediaType.APPLICATION_JSON)
                                            .contentType(MediaType.APPLICATION_JSON)
                                            .content("{\"question\":\"Hi\"}"))
                            .andExpect(status().isOk())
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            assertThat(frames)
                    .contains("thinking", "chat_failed")
                    .doesNotContain("provider details");
            assertThat(
                            objectMapper
                                    .readTree(frames.lines().toList().getLast())
                                    .path("type")
                                    .asText())
                    .isEqualTo("error");
        }

        @Test
        void streamsToolProgressAndRetainsTheSameActivityInHistory() throws Exception {
            org.mockito.Mockito.when(
                            aiProvider.sendStructuredPrompt(anyString(), anyString(), any()))
                    .thenReturn(
                            Mono.just(
                                    "{\"focus\":\"accounts\",\"period\":\"current\",\"subject\":\"\"}"),
                            Mono.just(
                                    "{\"focus\":\"none\",\"period\":\"current\",\"subject\":\"\"}"));
            org.mockito.Mockito.when(aiProvider.chat(any()))
                    .thenReturn(Mono.just("Account overview"));
            String frames =
                    mockMvc.perform(
                                    post("/api/v1/ai/chat/activity")
                                            .header("Authorization", "Bearer " + token)
                                            .header("X-Encryption-Session", encKey)
                                            .contentType(MediaType.APPLICATION_JSON)
                                            .content("{\"question\":\"Show my accounts\"}"))
                            .andExpect(status().isOk())
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            List<JsonNode> events = new java.util.ArrayList<>();
            for (String line : frames.lines().toList()) events.add(objectMapper.readTree(line));
            assertThat(events.getFirst().at("/data/0/kind").asText()).isEqualTo("thinking");
            assertThat(events)
                    .anyMatch(event -> "running".equals(event.at("/data/1/status").asText()));
            JsonNode done = events.getLast();
            assertThat(done.path("type").asText()).isEqualTo("answer");
            JsonNode steps = done.at("/data/activity");
            assertThat(steps.get(1).path("tool").asText()).isEqualTo("accounts");
            assertThat(steps.get(1).path("status").asText()).isEqualTo("done");
            String stored =
                    mockMvc.perform(
                                    get("/api/v1/ai/conversations/"
                                                    + done.at("/data/conversation_id").asLong())
                                            .header("Authorization", "Bearer " + token)
                                            .header("X-Encryption-Session", encKey))
                            .andExpect(status().isOk())
                            .andReturn()
                            .getResponse()
                            .getContentAsString();
            assertThat(objectMapper.readTree(stored).at("/messages/1/activity")).isEqualTo(steps);
        }

        @Test
        void dashboardSummaryUsesTheSignedInUsersRecordedBalance() throws Exception {
            String currency = defaultCurrencyProvider.resolveForUser(user.getId());
            AccountRequest account =
                    AccountRequest.builder()
                            .name("Private checking")
                            .type(AccountType.CHECKING)
                            .currency(currency)
                            .initialBalance(new BigDecimal("1876.54"))
                            .build();
            mockMvc.perform(
                            post("/api/v1/accounts")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(objectMapper.writeValueAsString(account)))
                    .andExpect(status().isCreated());
            org.mockito.Mockito.when(aiProvider.chat(any()))
                    .thenAnswer(
                            inv -> {
                                ChatInput input = inv.getArgument(0);
                                assertThat(input.instructions()).contains("1876.54 " + currency);
                                return Mono.just("Model summary: 1876.54 " + currency);
                            });
            AIDto.ChatRequest question =
                    AIDto.ChatRequest.builder()
                            .question(
                                    "Pouvez-vous me donner un résumé global de ma situation financière actuelle ?")
                            .includeFullContext(true)
                            .build();
            mockMvc.perform(
                            post("/api/v1/ai/chat")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(objectMapper.writeValueAsString(question)))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.response", containsString("1876.54 " + currency)))
                    .andExpect(jsonPath("$.response", not(containsString("Private checking"))));
        }

        private JsonNode postJson(String path, Object body, int expectedStatus) throws Exception {
            return objectMapper.readTree(
                    mockMvc.perform(
                                    post("/api/v1/" + path)
                                            .header("Authorization", "Bearer " + token)
                                            .header("X-Encryption-Session", encKey)
                                            .contentType(MediaType.APPLICATION_JSON)
                                            .content(objectMapper.writeValueAsBytes(body)))
                            .andDo(
                                    result -> {
                                        if (result.getResolvedException() != null)
                                            throw result.getResolvedException();
                                    })
                            .andExpect(status().is(expectedStatus))
                            .andReturn()
                            .getResponse()
                            .getContentAsByteArray());
        }

        @Test
        void modelReceivesComparableAccountValuesAndItsAnswerSurvivesReopening() throws Exception {
            user.setBaseCurrency("EUR");
            userRepository.save(user);
            for (String code : java.util.List.of("EUR", "XOF")) {
                currencies.save(Currency.builder().code(code).name(code).symbol(code).build());
            }
            JsonNode savings =
                    postJson(
                            "accounts",
                            AccountRequest.builder()
                                    .name("Savings")
                                    .type(AccountType.SAVINGS)
                                    .currency("XOF")
                                    .initialBalance(new BigDecimal("10000000"))
                                    .build(),
                            201);
            postJson(
                    "accounts",
                    AccountRequest.builder()
                            .name("Reserve")
                            .type(AccountType.CHECKING)
                            .currency("EUR")
                            .initialBalance(new BigDecimal("18400.21"))
                            .build(),
                    201);

            org.mockito.Mockito.when(aiProvider.chat(any()))
                    .thenAnswer(
                            inv -> {
                                ChatInput input = inv.getArgument(0);
                                assertThat(input.instructions())
                                        .contains(
                                                "Reserve",
                                                "18400.21 EUR",
                                                "Savings",
                                                "10000000 XOF = ",
                                                "Highest balance",
                                                "Lowest balance");
                                if (input.turns().size() == 1)
                                    return Mono.just(
                                            "My reading of the ledger puts Reserve first at 18400.21 EUR.");
                                assertThat(input.turns())
                                        .contains(
                                                new ChatInput.Turn(
                                                        "assistant",
                                                        "My reading of the ledger puts Reserve first at 18400.21 EUR."));
                                return Mono.just("Savings follows at 10000000 XOF.");
                            });
            JsonNode reply =
                    postJson(
                            "ai/chat",
                            AIDto.ChatRequest.builder()
                                    .question("What is the account with the highest balance?")
                                    .build(),
                            200);
            assertThat(reply.path("response").asText())
                    .contains("Reserve", "18400.21 EUR")
                    .doesNotContain("Savings", "153770");
            long id = reply.path("conversation_id").asLong();
            JsonNode lowest =
                    postJson(
                            "ai/chat",
                            AIDto.ChatRequest.builder()
                                    .question("And the lowest?")
                                    .conversationId(id)
                                    .build(),
                            200);
            assertThat(lowest.path("response").asText())
                    .contains("Savings", "10000000 XOF")
                    .doesNotContain("Reserve");
            JsonNode valuation = lowest.path("valuations").get(0);
            assertThat(valuation.path("baseCurrency").asText()).isEqualTo("EUR");
            assertThat(new BigDecimal(valuation.path("baseAmount").asText()))
                    .isEqualByComparingTo(
                            savings.path("exactValues").path("balanceInBaseCurrency").asText());
            JsonNode saved =
                    objectMapper
                            .readTree(
                                    mockMvc.perform(
                                                    get("/api/v1/ai/conversations/" + id)
                                                            .header(
                                                                    "Authorization",
                                                                    "Bearer " + token)
                                                            .header("X-Encryption-Session", encKey))
                                            .andExpect(status().isOk())
                                            .andReturn()
                                            .getResponse()
                                            .getContentAsByteArray())
                            .path("messages");
            assertThat(saved.get(saved.size() - 1).path("valuations"))
                    .isEqualTo(lowest.path("valuations"));
        }

        private void recordTransaction(
                long account, Long category, String currency, TransactionType type, int amount)
                throws Exception {
            TransactionRequest request =
                    TransactionRequest.builder()
                            .accountId(account)
                            .categoryId(category)
                            .currency(currency)
                            .type(type)
                            .amount(BigDecimal.valueOf(amount))
                            .date(LocalDate.now())
                            .description("Ledger fixture")
                            .build();
            postJson("transactions", request, 201);
        }

        @Test
        void advicePresetsAndFreeFormFollowupsUseTheLedgerAndSavedConversation() throws Exception {
            String currency = defaultCurrencyProvider.resolveForUser(user.getId());
            LocalDate today = LocalDate.now();
            AccountRequest checking =
                    AccountRequest.builder()
                            .name("Household")
                            .type(AccountType.CHECKING)
                            .currency(currency)
                            .initialBalance(BigDecimal.ZERO)
                            .build();
            long account = postJson("accounts", checking, 201).get("id").asLong();
            long food = postJson("categories", Map.of("name", "Groceries"), 201).get("id").asLong();
            BudgetRequest limit =
                    BudgetRequest.builder()
                            .categoryId(food)
                            .amount(BigDecimal.valueOf(100))
                            .currency(currency)
                            .period(BudgetPeriod.MONTHLY)
                            .rollover(false)
                            .startDate(today.withDayOfMonth(1))
                            .endDate(today.withDayOfMonth(today.lengthOfMonth()))
                            .build();
            postJson("budgets", limit, 201);
            recordTransaction(account, null, currency, TransactionType.INCOME, 500);
            recordTransaction(account, food, currency, TransactionType.EXPENSE, 24);
            recordTransaction(account, food, currency, TransactionType.EXPENSE, 36);

            String reply =
                    "Groceries account for 60 "
                            + currency
                            + " of spending. You have 40 "
                            + currency
                            + " left in that budget.";
            org.mockito.Mockito.when(aiProvider.chat(any()))
                    .thenAnswer(
                            invocation -> {
                                ChatInput input = invocation.getArgument(0);
                                assertThat(input.turns().getLast().content())
                                        .doesNotContain("<ledger>");
                                assertThat(input.instructions())
                                        .contains(
                                                "Month-to-date cash flow: 440.00 " + currency,
                                                "Budget remaining — \"Groceries\": 40.00 "
                                                        + currency,
                                                "Category expenses — \"Groceries\": 60.00 "
                                                        + currency)
                                        .doesNotContain("factIds", "[FACT]");
                                if (input.turns()
                                        .getLast()
                                        .content()
                                        .endsWith("Et si on réduisait ce poste de moitié ?")) {
                                    assertThat(input.turns())
                                            .contains(new ChatInput.Turn("assistant", reply));
                                }
                                return Mono.just(reply);
                            });
            Long conversationId = null;
            for (String question :
                    List.of(
                            "Hello! Can you analyze my spending patterns and tell me where most of my money is going?",
                            "Sur la base de mes revenus et dépenses, quelles recommandations budgétaires avez-vous pour moi ?",
                            "What are some practical tips to reduce my expenses and save more money?",
                            "Et si on réduisait ce poste de moitié ?")) {
                JsonNode result =
                        postJson(
                                "ai/chat",
                                AIDto.ChatRequest.builder()
                                        .question(question)
                                        .includeFullContext(true)
                                        .conversationId(conversationId)
                                        .build(),
                                200);
                assertThat(result.get("response").asText()).isEqualTo(reply);
                conversationId = result.get("conversation_id").asLong();
            }
            assertThat(conversationRepository.findByIdAndUser_Id(conversationId, user.getId()))
                    .isPresent();
        }

        @Test
        @DisplayName("Should return 401 when encryption session is missing")
        void shouldReturn500WhenMissingEncryptionKey() throws Exception {
            AIDto.ChatRequest request =
                    AIDto.ChatRequest.builder().question("What is my balance?").build();

            mockMvc.perform(
                            post("/api/v1/ai/chat")
                                    .header("Authorization", "Bearer " + token)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(objectMapper.writeValueAsString(request)))
                    .andExpect(status().isUnauthorized());
        }

        @Test
        void rejectsBlankAndOverlongChatMessages() throws Exception {
            for (String message : List.of("", "   ", "x".repeat(2001))) {
                mockMvc.perform(
                                post("/api/v1/ai/chat")
                                        .header("Authorization", "Bearer " + token)
                                        .header("X-Encryption-Session", encKey)
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(
                                                objectMapper.writeValueAsString(
                                                        Map.of("question", message))))
                        .andExpect(status().isBadRequest())
                        .andExpect(jsonPath("$.validationErrors.question").exists());
            }
        }

        @Test
        @DisplayName("Should return 401 when JWT token is missing")
        void shouldReturn401WhenNoToken() throws Exception {
            AIDto.ChatRequest request =
                    AIDto.ChatRequest.builder().question("What is my balance?").build();

            // A missing JWT requires authentication.
            mockMvc.perform(
                            post("/api/v1/ai/chat")
                                    .header("X-Encryption-Session", encKey)
                                    .contentType(MediaType.APPLICATION_JSON)
                                    .content(objectMapper.writeValueAsString(request)))
                    .andExpect(status().isUnauthorized());
        }
    }

    @Nested
    @DisplayName("GET /api/v1/ai/conversations Tests")
    class ListConversationsTests {

        @Test
        @DisplayName("Should return empty list when no conversations exist")
        void shouldReturnEmptyList() throws Exception {
            mockMvc.perform(
                            get("/api/v1/ai/conversations")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$").isArray())
                    .andExpect(jsonPath("$").isEmpty());
        }

        @Test
        @DisplayName("Should return list of conversations ordered by created date desc")
        void shouldReturnConversationsList() throws Exception {
            // Create test conversations with JSON messages
            List<AIDto.Message> messages1 =
                    List.of(
                            AIDto.Message.builder()
                                    .role("user")
                                    .content("Hello")
                                    .timestamp(LocalDateTime.now())
                                    .build());

            List<AIDto.Message> messages2 =
                    List.of(
                            AIDto.Message.builder()
                                    .role("user")
                                    .content("What's my balance?")
                                    .timestamp(LocalDateTime.now())
                                    .build());

            AIConversation conv1 =
                    AIConversation.builder()
                            .user(user)
                            .title("First Question")
                            .messages(objectMapper.writeValueAsString(messages1))
                            .createdAt(LocalDateTime.now().minusDays(2))
                            .updatedAt(LocalDateTime.now().minusDays(2))
                            .build();

            AIConversation conv2 =
                    AIConversation.builder()
                            .user(user)
                            .title("Second Question")
                            .messages(objectMapper.writeValueAsString(messages2))
                            .createdAt(LocalDateTime.now().minusDays(1))
                            .updatedAt(LocalDateTime.now().minusDays(1))
                            .build();

            conversationRepository.save(conv1);
            conversationRepository.save(conv2);
            // CreationTimestamp generates values on insert; set distinct persisted fixture dates
            // so this verifies newest-first ordering without depending on clock resolution.
            jdbcTemplate.update(
                    "UPDATE ai_conversations SET created_at = '2026-01-01T10:00:00' WHERE id = ?",
                    conv1.getId());
            jdbcTemplate.update(
                    "UPDATE ai_conversations SET created_at = '2026-01-02T10:00:00' WHERE id = ?",
                    conv2.getId());

            mockMvc.perform(
                            get("/api/v1/ai/conversations")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$").isArray())
                    .andExpect(jsonPath("$.length()").value(2))
                    .andExpect(jsonPath("$[0].title").value("Second Question"))
                    .andExpect(jsonPath("$[1].title").value("First Question"))
                    .andExpect(jsonPath("$[0].message_count").value(1))
                    .andExpect(jsonPath("$[0].created_at").exists())
                    .andExpect(jsonPath("$[0].updated_at").exists());
        }

        @Test
        @DisplayName("Should only return current user's conversations")
        void shouldIsolateUserConversations() throws Exception {
            // Create second user
            UserRegistrationRequest reg =
                    UserRegistrationRequest.builder()
                            .username("bob")
                            .email("bob@example.com")
                            .password("Password123!")
                            .masterPassword("Master123!")
                            .build();
            userService.registerUser(reg);
            User bob = userRepository.findByUsername("bob").orElseThrow();

            // Create conversations for both users
            AIConversation aliceConv =
                    AIConversation.builder()
                            .user(user)
                            .title("Alice's Question")
                            .messages("[]")
                            .createdAt(LocalDateTime.now())
                            .updatedAt(LocalDateTime.now())
                            .build();

            AIConversation bobConv =
                    AIConversation.builder()
                            .user(bob)
                            .title("Bob's Question")
                            .messages("[]")
                            .createdAt(LocalDateTime.now())
                            .updatedAt(LocalDateTime.now())
                            .build();

            conversationRepository.save(aliceConv);
            conversationRepository.save(bobConv);

            // Alice should only see her conversation
            mockMvc.perform(
                            get("/api/v1/ai/conversations")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.length()").value(1))
                    .andExpect(jsonPath("$[0].title").value("Alice's Question"));
        }
    }

    @Nested
    @DisplayName("GET /api/v1/ai/conversations/{id} Tests")
    class GetConversationTests {

        @Test
        @DisplayName("Should return conversation with full message history")
        void shouldReturnConversationDetails() throws Exception {
            List<AIDto.Message> messages =
                    List.of(
                            AIDto.Message.builder()
                                    .role("user")
                                    .content("What is my net worth?")
                                    .timestamp(LocalDateTime.now())
                                    .build(),
                            AIDto.Message.builder()
                                    .role("assistant")
                                    .content("Your net worth is $10,000.")
                                    .timestamp(LocalDateTime.now())
                                    .build());

            AIConversation conv =
                    AIConversation.builder()
                            .user(user)
                            .title("Test Conversation")
                            .messages(objectMapper.writeValueAsString(messages))
                            .createdAt(LocalDateTime.now())
                            .updatedAt(LocalDateTime.now())
                            .build();
            conv = conversationRepository.save(conv);

            mockMvc.perform(
                            get("/api/v1/ai/conversations/" + conv.getId())
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.id").value(conv.getId()))
                    .andExpect(jsonPath("$.title").value("Test Conversation"))
                    .andExpect(jsonPath("$.messages").isArray())
                    .andExpect(jsonPath("$.messages.length()").value(2))
                    .andExpect(jsonPath("$.messages[0].role").value("user"))
                    .andExpect(jsonPath("$.messages[0].content").value("What is my net worth?"))
                    .andExpect(jsonPath("$.messages[1].role").value("assistant"))
                    .andExpect(
                            jsonPath("$.messages[1].content").value("Your net worth is $10,000."))
                    .andExpect(jsonPath("$.created_at").exists())
                    .andExpect(jsonPath("$.updated_at").exists());
        }

        @Test
        @DisplayName("Should return 404 when conversation does not exist")
        void shouldReturn404WhenNotFound() throws Exception {
            mockMvc.perform(
                            get("/api/v1/ai/conversations/99999")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isNotFound());
        }

        @Test
        @DisplayName("Should return 404 when user tries to access another user's conversation")
        void shouldReturn404WhenUnauthorized() throws Exception {
            // Create second user
            UserRegistrationRequest reg =
                    UserRegistrationRequest.builder()
                            .username("bob")
                            .email("bob@example.com")
                            .password("Password123!")
                            .masterPassword("Master123!")
                            .build();
            userService.registerUser(reg);
            User bob = userRepository.findByUsername("bob").orElseThrow();

            // Create Bob's conversation
            AIConversation bobConv =
                    AIConversation.builder()
                            .user(bob)
                            .title("Bob's Private Chat")
                            .messages("[]")
                            .createdAt(LocalDateTime.now())
                            .updatedAt(LocalDateTime.now())
                            .build();
            bobConv = conversationRepository.save(bobConv);

            // Alice tries to access Bob's conversation
            mockMvc.perform(
                            get("/api/v1/ai/conversations/" + bobConv.getId())
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isNotFound());
        }
    }

    @Nested
    @DisplayName("DELETE /api/v1/ai/conversations/{id} Tests")
    class DeleteConversationTests {

        @Test
        @DisplayName("Should delete conversation successfully")
        void shouldDeleteConversation() throws Exception {
            AIConversation conv =
                    AIConversation.builder()
                            .user(user)
                            .title("To Delete")
                            .messages("[]")
                            .createdAt(LocalDateTime.now())
                            .updatedAt(LocalDateTime.now())
                            .build();
            conv = conversationRepository.save(conv);

            mockMvc.perform(
                            delete("/api/v1/ai/conversations/" + conv.getId())
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isNoContent());

            // Verify deletion
            assertThat(conversationRepository.findById(conv.getId())).isEmpty();
        }

        @Test
        @DisplayName("Should return 404 when deleting non-existent conversation")
        void shouldReturn404WhenDeletingNonExistent() throws Exception {
            mockMvc.perform(
                            delete("/api/v1/ai/conversations/99999")
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isNotFound());
        }

        @Test
        @DisplayName("Should return 404 when user tries to delete another user's conversation")
        void shouldReturn404WhenDeletingOthersConversation() throws Exception {
            // Create second user
            UserRegistrationRequest reg =
                    UserRegistrationRequest.builder()
                            .username("bob")
                            .email("bob@example.com")
                            .password("Password123!")
                            .masterPassword("Master123!")
                            .build();
            userService.registerUser(reg);
            User bob = userRepository.findByUsername("bob").orElseThrow();

            // Create Bob's conversation
            AIConversation bobConv =
                    AIConversation.builder()
                            .user(bob)
                            .title("Bob's Chat")
                            .messages("[]")
                            .createdAt(LocalDateTime.now())
                            .updatedAt(LocalDateTime.now())
                            .build();
            bobConv = conversationRepository.save(bobConv);

            // Alice tries to delete Bob's conversation
            mockMvc.perform(
                            delete("/api/v1/ai/conversations/" + bobConv.getId())
                                    .header("Authorization", "Bearer " + token)
                                    .header("X-Encryption-Session", encKey))
                    .andExpect(status().isNotFound());

            // Verify Bob's conversation still exists
            assertThat(conversationRepository.findById(bobConv.getId())).isPresent();
        }
    }
}
