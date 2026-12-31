package org.openfinance.service.bank;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.awaitility.Awaitility.await;
import static org.junit.jupiter.api.Assumptions.assumeTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.io.ByteArrayInputStream;
import java.math.BigDecimal;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.nio.file.Path;
import java.security.KeyPairGenerator;
import java.sql.Connection;
import java.time.Clock;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CyclicBarrier;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import javax.crypto.SecretKey;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.EnumSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.config.TestDatabaseConfig;
import org.openfinance.dto.AccountRequest;
import org.openfinance.dto.BankApi;
import org.openfinance.dto.ImportReviewRequest;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.dto.LoginRequest;
import org.openfinance.dto.LoginResponse;
import org.openfinance.dto.TransactionRuleRequest;
import org.openfinance.dto.UserRegistrationRequest;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.BankConnection;
import org.openfinance.entity.Category;
import org.openfinance.entity.Currency;
import org.openfinance.entity.CurrencyType;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.ImportSession;
import org.openfinance.entity.Institution;
import org.openfinance.entity.RuleActionType;
import org.openfinance.entity.RuleConditionField;
import org.openfinance.entity.RuleConditionOperator;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.InstitutionNotFoundException;
import org.openfinance.exception.ResourceNotFoundException;
import org.openfinance.mapper.TransactionMapper;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.BankConnectionRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.ImportSessionRepository;
import org.openfinance.repository.InstitutionRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionKeyCache;
import org.openfinance.service.AccountService;
import org.openfinance.service.AuthService;
import org.openfinance.service.ExchangeRateService;
import org.openfinance.service.ImportConfirmationExecutor;
import org.openfinance.service.ImportService;
import org.openfinance.service.OperationHistoryService;
import org.openfinance.service.TransactionRuleService;
import org.openfinance.service.TransactionService;
import org.openfinance.service.UserBackupArchive;
import org.openfinance.service.UserService;
import org.openfinance.service.ai.AIProvider;
import org.openfinance.service.parser.CsvParser;
import org.openfinance.util.DatabaseCleanupService;
import org.openfinance.util.ReportingClock;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.data.domain.PageRequest;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import reactor.core.publisher.Mono;

@SpringBootTest(
        properties = {
            "application.scheduled.crypto-list.mode=DEFAULT",
            "application.ai.categorization.enabled=true"
        })
@AutoConfigureMockMvc
@Import(TestDatabaseConfig.class)
@ActiveProfiles("test")
class BankSyncFlowTest {
    @Autowired private DatabaseCleanupService cleanup;
    @Autowired private CurrencyRepository currencies;
    @Autowired private UserRepository users;
    @Autowired private UserService userService;
    @Autowired private AuthService auth;
    @Autowired private EncryptionKeyCache cache;
    @Autowired private BankSyncService sync;
    @Autowired private BankSyncScheduler scheduler;
    @Autowired private BankConnectionRepository connections;
    @Autowired private BankVault vault;
    @Autowired private CategoryRepository categories;
    @Autowired private ImportSessionRepository sessions;
    @Autowired private InstitutionRepository institutions;
    @Autowired private ImportService imports;
    @Autowired private ImportConfirmationExecutor executor;
    @Autowired private OperationHistoryService history;
    @Autowired private TransactionRuleService rules;
    @Autowired private TransactionService ledger;
    @Autowired private TransactionMapper mapper;
    @Autowired private TransactionRepository transactions;
    @Autowired private AccountService accountService;
    @Autowired private AccountRepository accounts;
    @Autowired private ObjectMapper json;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private UserBackupArchive backups;
    @Autowired private MockMvc mvc;
    @MockBean private BankHttp http;
    @MockBean private AIProvider ai;
    @MockBean private ExchangeRateService rates;

    private static final String API = "/api/v1/bank-connections";
    private static final String ACCESS =
            "https://sample:permanent-secret@api.banksync.io/simplefin";
    private static final String TOKEN =
            Base64.getEncoder()
                    .encodeToString(
                            "https://api.banksync.io/simplefin/claim/one-time"
                                    .getBytes(StandardCharsets.UTF_8));
    private final LocalDate today = LocalDate.now(ZoneOffset.UTC);
    private final LocalDate day = today.minusDays(2);
    private Long owner;
    private LoginResponse login;
    private SecretKey key;

    @BeforeEach
    void setUp() throws Exception {
        cleanup.execute();
        lenient().when(ai.isAvailable()).thenReturn(Mono.just(false));
        currencies.save(Currency.builder().code("EUR").name("Euro").symbol("€").build());
        lenient()
                .when(rates.getExchangeRate(anyString(), anyString(), any()))
                .thenReturn(BigDecimal.ONE);
        lenient()
                .when(rates.convert(any(), anyString(), anyString()))
                .thenAnswer(call -> call.getArgument(0));
        lenient()
                .when(rates.convert(any(), anyString(), anyString(), any()))
                .thenAnswer(call -> call.getArgument(0));
        userService.registerUser(
                UserRegistrationRequest.builder()
                        .username("bankuser")
                        .email("bankuser@example.com")
                        .password("Password123!")
                        .masterPassword("Master123!")
                        .skipSeeding(true)
                        .build());
        owner = users.findByUsername("bankuser").orElseThrow().getId();
        userService.updateBaseCurrency(owner, "EUR");
        login =
                auth.login(
                        LoginRequest.builder()
                                .username("bankuser")
                                .password("Password123!")
                                .masterPassword("Master123!")
                                .build());
        key = cache.getKeyBySessionToken(login.getEncryptionKey()).orElseThrow();
        EncryptionContext.setKey(key);
        when(http.claim(any())).thenReturn(ACCESS);
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(snapshot());
    }

    private JsonNode snapshot() throws Exception {
        long at = day.atStartOfDay().toEpochSecond(ZoneOffset.UTC);
        return json.readTree(
                """
            {"accounts":[{"id":"acct","name":"Everyday","currency":"EUR","balance":"100.01",
            "balance-date":%1$d,"transactions":[
              {"id":"old","posted":%1$d,"amount":"-5.50","payee":"Bakery","description":"Bread"},
              {"id":"new","posted":%1$d,"amount":"10.03","payee":"Refund","description":"Shoes"},
              {"id":"pending","posted":%1$d,"pending":true,"amount":"-20"},
              {"id":"not-booked","posted":0,"amount":"-20"}]}]}
            """
                        .formatted(at));
    }

    @AfterEach
    void clear() {
        EncryptionContext.clear();
    }

    private Long connect() {
        return sync.connect(
                        owner,
                        null,
                        new BankApi.Setup(
                                BankConnection.Provider.SIMPLEFIN,
                                null,
                                TOKEN,
                                null,
                                null,
                                null,
                                null,
                                null,
                                null,
                                null))
                .id();
    }

    @Test
    void discoveryRequiresLoginAndReturnsOnlyPublicInstitutionInformation() throws Exception {
        String path = API + "/discovery/LUNCH_FLOW";
        String search = "{\"query\":\"Demo Savings\",\"country\":\"FR\"}";
        URI endpoint =
                URI.create("https://www.lunchflow.app/api/public/institutions?search=Demo+Savings");
        when(http.directory(endpoint))
                .thenReturn(
                        """
            {"institutions":[{"id":"never-disclose","name":"Demo Savings","countries":["FR"]}]}
            """);
        mvc.perform(post(path).contentType("application/json").content(search))
                .andExpect(status().isUnauthorized());
        mvc.perform(
                        post(path)
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType("application/json")
                                .content("{\"query\":\"Demo Savings\",\"country\":\"FR&bad\"}"))
                .andExpect(status().isBadRequest());
        String result =
                mvc.perform(
                                post(path)
                                        .header("Authorization", "Bearer " + login.getToken())
                                        .header("X-Encryption-Session", login.getEncryptionKey())
                                        .contentType("application/json")
                                        .content(search))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(result).contains("Demo Savings", "FR").doesNotContain("never-disclose");
        verify(http).directory(endpoint);
    }

    @Test
    void discoveryOpensOnlyTheNewestUsableConnectionForThisProviderAndUser() throws Exception {
        for (String id : List.of("older", "usable", "paused", "expired", "invalid")) {
            BankConnection connection = new BankConnection();
            connection.setUserId(owner);
            connection.setProvider(BankConnection.Provider.SOPHTRON);
            connection.setPaused(id.equals("paused"));
            if (id.equals("expired")) connection.setProblem("EXPIRED");
            if (id.equals("invalid")) connection.setProblem("AUTHORIZATION");
            BankState state = new BankState();
            state.clientId = id;
            state.secret =
                    Base64.getEncoder().encodeToString("fixture".getBytes(StandardCharsets.UTF_8));
            vault.seal(connection, state);
            connections.saveAndFlush(connection);
        }
        assertThat(connections.findForDiscovery(-1L, BankConnection.Provider.SOPHTRON)).isEmpty();
        assertThat(connections.findForDiscovery(owner, BankConnection.Provider.ENABLE_BANKING))
                .isEmpty();
        URI endpoint = URI.create("https://api.sophtron.com/api/Institution/GetInstitutionByName");
        Map<String, String> search = Map.of("InstitutionName", "Aster");
        when(http.json(eq("POST"), eq(endpoint), startsWith("FIApiAUTH:usable:"), eq(search)))
                .thenReturn(
                        json.readTree(
                                """
                 {"Institutions":[{"InstitutionID":"private-id","InstitutionName":"Aster Savings"}]}
                 """));
        String result =
                mvc.perform(
                                post(API + "/discovery/SOPHTRON")
                                        .header("Authorization", "Bearer " + login.getToken())
                                        .header("X-Encryption-Session", login.getEncryptionKey())
                                        .contentType("application/json")
                                        .content("{\"query\":\"Aster\"}"))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(result)
                .contains("Aster Savings")
                .doesNotContain("private-id", "usable", "fixture");
        verify(http).json(eq("POST"), eq(endpoint), startsWith("FIApiAUTH:usable:"), eq(search));
    }

    private BankApi.Connection connection() {
        return sync.list(owner).connections().getFirst();
    }

    private BankApi.Setup enableBankingSetup() throws Exception {
        when(http.json(eq("GET"), any(), anyString(), isNull()))
                .thenReturn(
                        json.readTree(
                                """
                    {"aspsps":[{"name":"Test Bank","maximum_consent_validity":15552000}]}
                    """));
        when(http.json(
                        eq("POST"),
                        eq(URI.create("https://api.enablebanking.com/auth")),
                        anyString(),
                        any()))
                .thenReturn(
                        json.createObjectNode()
                                .put("url", "https://tilisy-sandbox.enablebanking.com/ais/start"));
        var keys = KeyPairGenerator.getInstance("RSA").generateKeyPair();
        return new BankApi.Setup(
                BankConnection.Provider.ENABLE_BANKING,
                "app",
                Base64.getEncoder().encodeToString(keys.getPrivate().getEncoded()),
                "FR",
                null,
                "Test Bank",
                "https://home.example/bank-connections",
                null,
                null,
                null);
    }

    private String consentNonce(Long id) {
        return vault.open(connections.findById(id).orElseThrow()).authState;
    }

    private Long authorizeUnknownCurrency(BankApi.Setup setup) throws Exception {
        Long id = sync.connect(owner, null, setup).id();
        when(http.json(
                        eq("POST"),
                        eq(URI.create("https://api.enablebanking.com/sessions")),
                        anyString(),
                        any()))
                .thenReturn(
                        json.readTree(
                                """
                            {"session_id":"session","accounts":[{"uid":"checking","currency":"XXX",
                             "name":"Everyday","identification_hash":"persistent"}]}
                            """));
        sync.advance(owner, id, new BankApi.Reply("accepted", consentNonce(id), null));
        return id;
    }

    @Test
    void enableBankingResolvesCurrencyBeforeLinkingAndKeepsItThroughSync() throws Exception {
        BankApi.Setup setup = enableBankingSetup();
        URI balances = URI.create("https://api.enablebanking.com/accounts/checking/balances");
        URI transactions =
                URI.create(
                        "https://api.enablebanking.com/accounts/checking/transactions?transaction_status=BOOK&date_from="
                                + today.minusDays(30)
                                + "&date_to="
                                + today);
        when(http.json(eq("GET"), eq(balances), anyString(), isNull()))
                .thenReturn(
                        json.readTree(
                                """
                            {"balances":[{"balance_type":"ITBD","balance_amount":{"amount":"42.15","currency":"EUR"}}]}
                            """));
        Long id = authorizeUnknownCurrency(setup);
        BankApi.Account remote = connection().accounts().getFirst();
        assertThat(remote.currency()).isEqualTo("EUR");
        assertThat(remote.balance()).isEqualByComparingTo("42.15");
        assertThat(remote.accountId()).isNull();
        assertThat(sync.list(owner).reviews()).isEmpty();
        verify(http, never()).json(eq("GET"), eq(transactions), anyString(), isNull());

        when(http.json(eq("GET"), eq(transactions), anyString(), isNull()))
                .thenReturn(json.readTree("{\"transactions\":[]}"));
        map(id, null);
        BankApi.Account linked = connection().accounts().getFirst();
        assertThat(connection().problem()).isNull();
        assertThat(linked.key()).isEqualTo(remote.key());
        assertThat(accountService.getAccountById(linked.accountId(), owner).getCurrency())
                .isEqualTo("EUR");
        verify(http).json(eq("GET"), eq(transactions), anyString(), isNull());
    }

    @Test
    void enableBankingDiscoversNewAccountsOnRenewalAlongsideLinkedAccounts() throws Exception {
        BankApi.Setup setup = enableBankingSetup();
        URI balances = URI.create("https://api.enablebanking.com/accounts/checking/balances");
        URI reserve = URI.create("https://api.enablebanking.com/accounts/reserve/balances");
        JsonNode euro =
                json.readTree(
                        """
                {"balances":[{"balance_type":"ITBD","balance_amount":{"amount":"0","currency":"EUR"}}]}
                """);
        when(http.json(eq("GET"), eq(balances), anyString(), isNull())).thenReturn(euro);
        when(http.json(
                        eq("GET"),
                        argThat(uri -> uri.getPath().equals("/accounts/checking/transactions")),
                        anyString(),
                        isNull()))
                .thenReturn(json.readTree("{\"transactions\":[]}"));
        Long id = authorizeUnknownCurrency(setup);
        map(id, null);
        Long linkedId = connection().accounts().getFirst().accountId();
        assertThat(linkedId).isNotNull();

        sync.connect(owner, id, setup);
        when(http.json(
                        eq("POST"),
                        eq(URI.create("https://api.enablebanking.com/sessions")),
                        anyString(),
                        any()))
                .thenReturn(
                        json.readTree(
                                """
                        {"session_id":"renewed","accounts":[
                          {"uid":"checking","identification_hash":"persistent","currency":"XXX"},
                          {"uid":"reserve","identification_hash":"new","currency":"XXX"}]}
                        """));
        when(http.json(eq("GET"), eq(reserve), anyString(), isNull())).thenReturn(euro);
        sync.advance(owner, id, new BankApi.Reply("renewed", consentNonce(id), null));
        BankApi.Connection renewed = connection();
        assertThat(renewed.problem()).isNull();
        assertThat(renewed.accounts().getFirst().accountId()).isEqualTo(linkedId);
        assertThat(renewed.accounts().getLast().accountId()).isNull();
        assertThat(renewed.accounts().getLast().currency()).isEqualTo("EUR");
        sync.sync(owner, id, false);
        verify(http).json(eq("GET"), eq(reserve), anyString(), isNull());
        verify(http, never())
                .json(
                        eq("GET"),
                        argThat(uri -> uri.getPath().equals("/accounts/reserve/transactions")),
                        anyString(),
                        isNull());
    }

    @Test
    void enableBankingRechecksUnknownCurrencyOnReauthorizationBeforeLinking() throws Exception {
        BankApi.Setup setup = enableBankingSetup();
        URI balances = URI.create("https://api.enablebanking.com/accounts/checking/balances");
        when(http.json(eq("GET"), eq(balances), anyString(), isNull()))
                .thenThrow(new BankSyncException(BankSyncException.Code.PROVIDER))
                .thenReturn(
                        json.readTree(
                                """
                            {"balances":[{"balance_type":"CLBD","balance_amount":{"amount":"0","currency":"EUR"}}]}
                            """));
        Long id = authorizeUnknownCurrency(setup);
        BankApi.Connection saved = connection();
        BankApi.Account remote = saved.accounts().getFirst();
        assertThat(remote.currency()).isEqualTo("XXX");
        assertThat(remote.sync().problem()).isEqualTo("PROVIDER");
        assertThat(saved.authorizing()).isFalse();
        assertThat(saved.problem()).isNull();
        currencies.save(Currency.builder().code("XXX").name("Unknown").symbol("¤").build());
        assertThatThrownBy(() -> map(id, null))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("CURRENCY_UNKNOWN");

        sync.connect(owner, id, setup);
        sync.advance(owner, id, new BankApi.Reply("renewed", consentNonce(id), null));
        BankApi.Connection checked = connection();
        BankApi.Account updated = checked.accounts().getFirst();
        assertThat(updated.key()).isEqualTo(remote.key());
        assertThat(updated.currency()).isEqualTo("EUR");
        assertThat(updated.sync()).isNull();
        assertThat(updated.balance()).isEqualByComparingTo("0");
        assertThat(updated.accountId()).isNull();
        assertThat(checked.authorizing()).isFalse();
        assertThat(checked.problem()).isNull();
        assertThat(sync.list(owner).reviews()).isEmpty();
        verify(http, never())
                .json(
                        eq("GET"),
                        argThat(uri -> uri.getPath().endsWith("/transactions")),
                        anyString(),
                        isNull());
    }

    @Test
    void enableBankingKeepsMultiCurrencyAccountsUnlinked() throws Exception {
        BankApi.Setup setup = enableBankingSetup();
        URI balances = URI.create("https://api.enablebanking.com/accounts/checking/balances");
        when(http.json(eq("GET"), eq(balances), anyString(), isNull()))
                .thenReturn(
                        json.readTree(
                                """
                    {"balances":[
                        {"balance_type":"ITBD","balance_amount":{"amount":"4","currency":"EUR"}},
                        {"balance_type":"ITAV","balance_amount":{"amount":"3","currency":"USD"}}]}
                    """));
        Long id = authorizeUnknownCurrency(setup);
        BankApi.Account account = connection().accounts().getFirst();
        assertThat(account.currency()).isEqualTo("XXX");
        assertThat(account.sync().problem()).isEqualTo("MULTIPLE_CURRENCIES");
        assertThat(account.balance()).isNull();
        assertThatThrownBy(() -> map(id, 1L))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("MULTIPLE_CURRENCIES");
        assertThatThrownBy(() -> confirm(id, account, "EUR"))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("MULTIPLE_CURRENCIES");
        assertThat(connection().accounts().getFirst()).isEqualTo(account);
    }

    private BankApi.Selection confirmed(BankApi.Account remote, String currency) {
        return new BankApi.Selection(
                remote.key(),
                null,
                remote.name(),
                remote.type(),
                today.minusDays(30),
                null,
                false,
                currency);
    }

    private void confirm(Long id, BankApi.Account remote, String currency) {
        sync.select(owner, id, new BankApi.Mapping(List.of(confirmed(remote, currency))));
    }

    @Test
    void enableBankingHonorsConfirmationUntilReauthorizationContradictsIt() throws Exception {
        BankApi.Setup setup = enableBankingSetup();
        URI balances = URI.create("https://api.enablebanking.com/accounts/checking/balances");
        URI details = URI.create("https://api.enablebanking.com/accounts/checking/details");
        when(http.json(eq("GET"), eq(balances), anyString(), isNull()))
                .thenReturn(json.readTree("{\"balances\":[]}"));
        when(http.json(eq("GET"), eq(details), anyString(), isNull()))
                .thenReturn(json.readTree("{\"currency\":\"XXX\"}"));
        when(http.json(
                        eq("GET"),
                        argThat(uri -> uri.getPath().endsWith("/transactions")),
                        anyString(),
                        isNull()))
                .thenReturn(
                        json.readTree(
                                """
                    {"transactions":[{"status":"BOOK","booking_date":"%s","credit_debit_indicator":"CRDT",
                    "entry_reference":"income","transaction_amount":{"amount":"18.00","currency":"EUR"}}]}
                    """
                                        .formatted(day)));
        Long id = authorizeUnknownCurrency(setup);
        BankApi.Account discovered = connection().accounts().getFirst();
        confirm(id, discovered, "EUR");
        BankApi.Account linked = connection().accounts().getFirst();
        assertThat(linked.currencyConfirmedManually()).isTrue();
        assertThat(linked.currency()).isEqualTo("EUR");
        assertThat(linked.sync()).isNull();
        assertThat(syncedThrough(linked.accountId())).isEqualTo(today.toString());
        assertThat(sync.list(owner).reviews()).extracting(BankApi.Review::count).containsExactly(1);

        sync.connect(owner, id, setup);
        when(http.json(
                        eq("POST"),
                        eq(URI.create("https://api.enablebanking.com/sessions")),
                        anyString(),
                        any()))
                .thenReturn(
                        json.readTree(
                                """
                    {"session_id":"renewed","accounts":[{"uid":"checking","currency":"GBP",
                        "name":"Everyday","identification_hash":"persistent"}]}
                    """));
        sync.advance(owner, id, new BankApi.Reply("renewed", consentNonce(id), null));
        assertThat(connection().accounts()).hasSize(1);
        BankApi.Account changed = connection().accounts().getFirst();
        assertThat(changed.key()).isEqualTo(discovered.key());
        assertThat(changed.accountId()).isEqualTo(linked.accountId());
        assertThat(changed.sync().problem()).isEqualTo("CURRENCY_CONFLICT");
        assertThat(changed.canReviewOpening()).isFalse();
        verify(http)
                .json(
                        eq("GET"),
                        argThat(uri -> uri.getPath().endsWith("/transactions")),
                        anyString(),
                        isNull());
    }

    @Test
    void enableBankingManualChoiceWorksAfterFailedDetailsAndStopsForADifferentBookedCurrency()
            throws Exception {
        BankApi.Setup setup = enableBankingSetup();
        when(http.json(
                        eq("GET"),
                        eq(URI.create("https://api.enablebanking.com/accounts/checking/balances")),
                        anyString(),
                        isNull()))
                .thenReturn(json.readTree("{\"balances\":[]}"));
        when(http.json(
                        eq("GET"),
                        eq(URI.create("https://api.enablebanking.com/accounts/checking/details")),
                        anyString(),
                        isNull()))
                .thenThrow(new BankSyncException(BankSyncException.Code.PROVIDER));
        when(http.json(
                        eq("GET"),
                        argThat(uri -> uri.getPath().endsWith("/transactions")),
                        anyString(),
                        isNull()))
                .thenReturn(
                        json.readTree(
                                """
                    {"transactions":[{"status":"BOOK","booking_date":"%s","credit_debit_indicator":"CRDT",
                    "entry_reference":"foreign","transaction_amount":{"amount":"18.00","currency":"USD"}}]}
                    """
                                        .formatted(day)));
        Long id = authorizeUnknownCurrency(setup);
        BankApi.Account remote = connection().accounts().getFirst();
        assertThat(remote.sync().problem()).isEqualTo("PROVIDER");
        confirm(id, remote, "EUR");
        BankApi.Account linked = connection().accounts().getFirst();
        assertThat(connection().problem()).isNull();
        assertThat(linked.sync().problem()).isEqualTo("CURRENCY_CONFLICT");
        assertThat(syncedThrough(linked.accountId())).isNull();
        assertThat(sync.list(owner).reviews()).isEmpty();
    }

    @Test
    void confirmationRequiresAnActiveSupportedCurrencyAndCannotOverrideTheBank() throws Exception {
        ObjectNode response = multipleBanks();
        ((ObjectNode) response.at("/accounts/0")).remove("currency");
        Long id = connect();
        BankApi.Account remote = connection().accounts().getFirst();
        assertThat(remote.currency()).isEqualTo("XXX");
        assertThat(remote.balance()).isNull();
        currencies.save(Currency.builder().code("XXX").name("Unknown").symbol("?").build());
        currencies.save(
                Currency.builder().code("GBP").name("Pound").symbol("£").isActive(false).build());
        currencies.save(
                Currency.builder()
                        .code("CAD")
                        .name("Token")
                        .symbol("$")
                        .type(CurrencyType.CRYPTO)
                        .build());
        for (String invalid : List.of("XXX", "ZZZ", "USD", "GBP", "CAD", "XTS", "$", " ", "eur")) {
            assertThatThrownBy(() -> confirm(id, remote, invalid))
                    .isInstanceOf(BankSyncException.class)
                    .hasMessage("CURRENCY_UNKNOWN");
        }
        assertThatThrownBy(() -> map(id, null)).hasMessage("CURRENCY_UNKNOWN");
        assertThatThrownBy(() -> confirm(id, connection().accounts().get(1), "EUR"))
                .hasMessage("MAPPING");
        assertThat(accounts.findByUserId(owner)).isEmpty();
        assertThat(connection().accounts().getFirst()).isEqualTo(remote);
    }

    @Test
    void manualCurrencySurvivesAPausedLinkAndSyncAndIsForgottenWhenUnlinked() throws Exception {
        currencies.save(Currency.builder().code("CAD").name("Canadian dollar").symbol("$").build());
        ObjectNode response = multipleBanks();
        ((ObjectNode) response.at("/accounts/0")).put("currency", "$");
        Long id = connect();
        BankApi.Account remote = connection().accounts().getFirst();
        sync.schedule(owner, id, new BankApi.Schedule(false, true));

        mvc.perform(
                        post(API + "/" + id + "/accounts")
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        json.writeValueAsString(
                                                new BankApi.Mapping(
                                                        List.of(confirmed(remote, "CAD"))))))
                .andExpect(status().isNoContent());
        EncryptionContext.setKey(key);
        BankApi.Account linked = connection().accounts().getFirst();
        assertThat(linked.currencyConfirmedManually()).isTrue();
        assertThat(linked.currency()).isEqualTo("CAD");
        assertThat(accountService.getAccountById(linked.accountId(), owner).getCurrency())
                .isEqualTo("CAD");
        assertThat(sync.list(owner).reviews()).isEmpty();
        sync.schedule(owner, id, new BankApi.Schedule(false, false));
        sync.sync(owner, id, false);
        sync.syncAccount(owner, id, remote.key());
        BankApi.Review review = sync.list(owner).reviews().getFirst();
        assertThat(imports.reviewTransactions(review.id(), owner))
                .hasSize(2)
                .extracting(ImportedTransaction::getCurrency)
                .containsOnly("CAD");
        assertThat(connection().accounts().getFirst().currency()).isEqualTo("CAD");

        sync.unlink(owner, id, remote.key());
        BankApi.Account unlinked = connection().accounts().getFirst();
        assertThat(unlinked.currencyConfirmedManually()).isFalse();
        assertThat(unlinked.currency()).isEqualTo("XXX");
        assertThatThrownBy(() -> map(id, linked.accountId())).hasMessage("CURRENCY_UNKNOWN");
        BankApi.Selection wrong =
                new BankApi.Selection(
                        remote.key(), linked.accountId(), null, null, day, null, false, "EUR");
        assertThatThrownBy(() -> sync.select(owner, id, new BankApi.Mapping(List.of(wrong))))
                .hasMessage("MAPPING");
        assertThat(connection().accounts().getFirst().currency()).isEqualTo("XXX");
    }

    @Test
    void autoAddWaitsForACurrencyMatchBeforeTheFirstImport() throws Exception {
        ObjectNode response = multipleBanks();
        ObjectNode checking = (ObjectNode) response.at("/accounts/0");
        checking.remove("currency");
        Long id = connect();
        List<BankApi.Account> rows = connection().accounts();
        // The bank starts reporting a currency between discovery and the first read.
        checking.put("currency", "GBP");
        sync.select(
                owner,
                id,
                new BankApi.Mapping(
                        List.of(confirmed(rows.getFirst(), "EUR"), confirmed(rows.get(1), null)),
                        true));
        awaitPosting();
        BankApi.Account blocked = connection().accounts().getFirst();
        assertThat(blocked.sync().problem()).isEqualTo("CURRENCY_CONFLICT");
        assertThat(syncedThrough(blocked.accountId())).isNull();
        assertThat(transactions.findByAccountId(blocked.accountId())).isEmpty();
        assertThat(transactions.findByAccountId(connection().accounts().get(1).accountId()))
                .hasSize(1);
        assertThat(sync.list(owner).reviews()).isEmpty();

        checking.put("currency", "EUR");
        sync.syncAccount(owner, id, blocked.key());
        awaitPosting();
        assertThat(connection().accounts().getFirst().sync().problem()).isNull();
        assertThat(syncedThrough(blocked.accountId())).isEqualTo(today.toString());
        assertThat(transactions.findByAccountId(blocked.accountId())).hasSize(2);
        assertThat(accountService.getAccountById(blocked.accountId(), owner).getBalance())
                .isEqualByComparingTo("100.01");
    }

    @Test
    void conflictFreezesOnlyThatLinkUntilTheBankConfirmsTheCurrency() throws Exception {
        ObjectNode response = multipleBanks();
        ObjectNode checking = (ObjectNode) response.at("/accounts/0");
        checking.remove("currency");
        Long id = connect();
        List<BankApi.Account> rows = connection().accounts();
        sync.select(
                owner,
                id,
                new BankApi.Mapping(
                        List.of(confirmed(rows.getFirst(), "EUR"), confirmed(rows.get(1), null))));
        BankApi.Account linked = connection().accounts().getFirst();
        Long savings = connection().accounts().get(1).accountId();
        jdbc.update(
                "UPDATE bank_account_links SET synced_through=? WHERE connection_id=?",
                day.toString(),
                id);
        for (int i = 0; i < 2; i++) {
            ((ArrayNode) response.at("/accounts/" + i + "/transactions"))
                    .addObject()
                    .put("id", "fresh")
                    .put("amount", "3.25")
                    .put("posted", today.atStartOfDay().toEpochSecond(ZoneOffset.UTC));
        }
        checking.put("currency", "USD");
        sync.sync(owner, id, false);
        BankApi.Account blocked = connection().accounts().getFirst();
        assertThat(blocked.sync().problem()).isEqualTo("CURRENCY_CONFLICT");
        assertThat(blocked.balance()).isNull();
        assertThat(blocked.difference()).isNull();
        assertThat(blocked.canReviewOpening()).isFalse();
        assertThatThrownBy(() -> sync.reviewOpening(owner, id, blocked.key()))
                .hasMessage("CURRENCY_CONFLICT");
        assertThat(syncedThrough(linked.accountId())).isEqualTo(day.toString());
        assertThat(syncedThrough(savings)).isEqualTo(today.toString());
        assertThat(sync.list(owner).reviews())
                .extracting(BankApi.Review::accountId)
                .containsExactlyInAnyOrder(linked.accountId(), savings, savings);
        checking.put("currency", "XXX");
        sync.syncAccount(owner, id, linked.key());
        assertThat(connection().accounts().getFirst().sync().problem())
                .isEqualTo("CURRENCY_CONFLICT");
        assertThat(syncedThrough(linked.accountId())).isEqualTo(day.toString());
        checking.put("currency", "EUR");
        sync.syncAccount(owner, id, linked.key());
        assertThat(connection().accounts().getFirst().sync().problem()).isNull();
        assertThat(syncedThrough(linked.accountId())).isEqualTo(today.toString());
        assertThat(sync.list(owner).reviews())
                .extracting(BankApi.Review::accountId)
                .containsExactlyInAnyOrder(
                        linked.accountId(), linked.accountId(), savings, savings);
    }

    @Test
    void enableBankingEndsOnlyTheMatchingConsentAndCanReconnectAfterFailure() throws Exception {
        URI sessionsEndpoint = URI.create("https://api.enablebanking.com/sessions");
        BankApi.Setup setup = enableBankingSetup();
        Long id = sync.connect(owner, null, setup).id();
        String nonce = consentNonce(id);
        assertThat(connection().authorizing()).isTrue();
        assertThatThrownBy(
                        () ->
                                sync.advance(
                                        owner,
                                        id,
                                        new BankApi.Reply(null, "unrelated", null, "server_error")))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("AUTHORIZATION");
        assertThat(connection().authorizing()).isTrue();
        assertThat(connection().problem()).isNull();

        mvc.perform(
                        post(API + "/" + id + "/continue")
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        json.writeValueAsBytes(
                                                new BankApi.Reply(
                                                        null, nonce, null, "server_error"))))
                .andExpect(status().isNoContent());
        EncryptionContext.setKey(key);
        assertThat(connection().authorizing()).isFalse();
        assertThat(connection().problem()).isEqualTo("CONSENT_UNAVAILABLE");
        assertThat(connection().validUntil()).isNull();
        BankState failed = vault.open(connections.findById(id).orElseThrow());
        assertThat(failed.authState).isNull();
        assertThat(failed.started).isNull();
        assertThat(failed.session).isNull();
        assertThatThrownBy(() -> sync.advance(owner, id, new BankApi.Reply("late", nonce, null)))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("AUTHORIZATION");
        verify(http, never()).json(eq("POST"), eq(sessionsEndpoint), anyString(), any());

        sync.connect(owner, id, setup);
        String retry = consentNonce(id);
        assertThat(retry).isNotEqualTo(nonce);
        assertThat(connection().problem()).isNull();
        assertThat(connection().authorizing()).isTrue();
    }

    @Test
    void enableBankingStopsAfterASpentCodeAndSkipsDailySyncAfterFailedRenewal() throws Exception {
        URI sessionsEndpoint = URI.create("https://api.enablebanking.com/sessions");
        BankApi.Setup setup = enableBankingSetup();
        Long id = sync.connect(owner, null, setup).id();
        String retry = consentNonce(id);
        when(http.json(eq("POST"), eq(sessionsEndpoint), anyString(), any()))
                .thenThrow(new BankSyncException(BankSyncException.Code.PROVIDER))
                .thenReturn(
                        json.readTree(
                                """
                    {"session_id":"session","accounts":[{"uid":"uid","identification_hash":"hash","currency":"EUR"}]}
                    """));
        assertThatThrownBy(() -> sync.advance(owner, id, new BankApi.Reply("spent", retry, null)))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("CONSENT_FAILED");
        assertThat(connection().authorizing()).isFalse();
        assertThat(connection().problem()).isEqualTo("CONSENT_FAILED");

        sync.connect(owner, id, setup);
        String fresh = consentNonce(id);
        sync.advance(owner, id, new BankApi.Reply("accepted", fresh, null));
        assertThat(connection().authorizing()).isFalse();
        assertThat(connection().problem()).isNull();
        assertThat(connection().accounts()).hasSize(1);
        assertThat(connection().validUntil()).isNotNull();

        sync.schedule(owner, id, new BankApi.Schedule(true, true));
        map(id, null);
        sync.schedule(owner, id, new BankApi.Schedule(true, false));
        LocalDateTime cutoff = LocalDateTime.now(ZoneOffset.UTC).plusDays(1);
        assertThat(connections.findDue(cutoff)).hasSize(1);
        assertThat(connections.findForDiscovery(owner, BankConnection.Provider.ENABLE_BANKING))
                .isPresent();
        Long linked = connection().accounts().getFirst().accountId();
        sync.connect(owner, id, setup);
        sync.advance(owner, id, new BankApi.Reply(null, consentNonce(id), null, "access_denied"));
        assertThatThrownBy(() -> sync.sync(owner, id, false))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("AUTHORIZATION");
        assertThat(connection().problem()).isEqualTo("CONSENT_DENIED");
        assertThat(connection().accounts().getFirst().accountId()).isEqualTo(linked);
        assertThat(connection().validUntil()).isNull();
        assertThat(connections.findDue(cutoff)).isEmpty();
        assertThat(connections.findForDiscovery(owner, BankConnection.Provider.ENABLE_BANKING))
                .isEmpty();
    }

    private void map(Long id, Long accountId) {
        map(id, accountId, null);
    }

    private void map(Long id, Long accountId, Boolean autoAdd) {
        String remote = connection().accounts().getFirst().key();
        sync.select(
                owner,
                id,
                new BankApi.Mapping(
                        List.of(
                                new BankApi.Selection(
                                        remote,
                                        accountId,
                                        "Checking",
                                        AccountType.CHECKING,
                                        today.minusDays(30))),
                        autoAdd));
    }

    private void awaitPosting() {
        await().pollInSameThread()
                .atMost(Duration.ofSeconds(15))
                .until(
                        () ->
                                sync.list(owner).reviews().stream()
                                        .noneMatch(BankApi.Review::importing));
    }

    private void existingCsv(Long accountId) throws Exception {
        ImportedTransaction row =
                ImportedTransaction.builder()
                        .lineNumber(1)
                        .transactionDate(day)
                        .payee("Bakery")
                        .amount(new BigDecimal("-5.50"))
                        .currency("EUR")
                        .description("Bread")
                        .memo("Keep this note")
                        .build();
        importCsv(accountId, row);
    }

    private void importCsv(Long accountId, ImportedTransaction row) throws Exception {
        ImportSession csv =
                sessions.save(
                        ImportSession.builder()
                                .userId(owner)
                                .accountId(accountId)
                                .fileName("last-month.csv")
                                .fileFormat("CSV")
                                .uploadId(UUID.randomUUID().toString())
                                .status(ImportSession.ImportStatus.PARSED)
                                .totalTransactions(1)
                                .metadata(
                                        json.writeValueAsString(
                                                Map.of(
                                                        "transactions",
                                                        List.of(row),
                                                        "fileCurrency",
                                                        "EUR")))
                                .build());
        assertThat(
                        imports.confirmImport(csv.getId(), owner, accountId, Map.of(), true)
                                .getImportedCount())
                .isOne();
    }

    @ParameterizedTest
    @ValueSource(booleans = {false, true})
    void bankAndFileUseTheSameStatementFieldsAndHistoryBranch(boolean automatic) throws Exception {
        Long account = existingAccount(AccountType.CHECKING, BigDecimal.ZERO);
        Category car = categories.save(Category.builder().userId(owner).name("Automobile").build());
        Category maintenance =
                categories.save(
                        Category.builder()
                                .userId(owner)
                                .parentId(car.getId())
                                .name("Entretien")
                                .build());
        categories.save(Category.builder().userId(owner).name("Entretien").build());
        String details = "DU 171126 GARAGE CENTRE CARTE 1234XXXXXXXX5678 FRA";
        String csv =
                "date;amount;currency;payee;comment;category\n"
                        + day.minusDays(7)
                        + ";-12.40;EUR;FACTURE CARTE;"
                        + details.replace("GARAGE CENTRE", "GARAGE    CENTRE")
                        + ";Automobile:Entretien";
        importCsv(
                account,
                new CsvParser()
                        .parseFile(
                                new ByteArrayInputStream(csv.getBytes(StandardCharsets.UTF_8)),
                                "history.csv")
                        .getFirst());

        Long id =
                enableBankingTransactions(
                        json.readTree(
                                """
            {"transactions":[{"status":"BOOK","booking_date":"%s","credit_debit_indicator":"DBIT",
            "transaction_amount":{"amount":"15.25","currency":"EUR"},"bank_transaction_code":{"code":"7"},
            "remittance_information":["FACTURE CARTE %s 15,25EUR"]}]}
            """
                                        .formatted(day, details)));
        map(id, account, automatic);
        if (automatic) {
            awaitPosting();
        } else {
            BankApi.Review batch = sync.list(owner).reviews().getFirst();
            List<ImportedTransaction> rows = imports.reviewTransactions(batch.id(), owner);
            assertThat(rows.getFirst().getCategory()).isEqualTo("Automobile:Entretien");
            assertThat(rows.getFirst().getSourceCategoryId()).isNull();
            imports.updateParsedTransactions(batch.id(), rows, owner);
            imports.confirmImport(batch.id(), owner, account, Map.of(), true);
        }
        sync.sync(owner, id, false);
        assertThat(connection().lastCount()).isZero();
        assertThat(transactions.findByAccountId(account))
                .hasSize(2)
                .allSatisfy(
                        row -> {
                            assertThat(row.getCategoryId()).isEqualTo(maintenance.getId());
                            assertThat(row.getPayee()).isEqualTo("FACTURE CARTE");
                            assertThat(row.getDescription()).isEqualTo("FACTURE CARTE");
                            assertThat(row.getNotes()).isEqualTo(details);
                        });
    }

    private Long enableBankingTransactions(JsonNode response) throws Exception {
        BankApi.Setup setup = enableBankingSetup();
        when(http.json(
                        eq("GET"),
                        eq(URI.create("https://api.enablebanking.com/accounts/checking/balances")),
                        anyString(),
                        isNull()))
                .thenReturn(
                        json.readTree(
                                """
                    {"balances":[{"balance_type":"ITBD","balance_amount":{"amount":"42.15","currency":"EUR"}}]}
                    """));
        when(http.json(
                        eq("GET"),
                        argThat(uri -> uri.getPath().endsWith("/transactions")),
                        anyString(),
                        isNull()))
                .thenReturn(response);
        return authorizeUnknownCurrency(setup);
    }

    @Test
    void enableBankingKeepsThePartyAndNoteWhileDescriptionRulesSeeTheRemittance() throws Exception {
        JsonNode response =
                json.readTree(
                        """
            {"transactions":[{"status":"BOOK","booking_date":"%s","credit_debit_indicator":"DBIT",
            "transaction_amount":{"amount":"5.25","currency":"EUR"},"creditor":{"name":"Market"},
            "remittance_information":["Refund","adjustment"],"note":"Receipt 42"}]}
            """
                                .formatted(day));
        Category category =
                categories.save(Category.builder().userId(owner).name("Adjustments").build());
        refundRule(RuleActionType.SET_CATEGORY, "Adjustments");
        Long id = enableBankingTransactions(response);
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        assertThat(transactions.findByAccountId(batch.accountId()))
                .singleElement()
                .satisfies(
                        row -> {
                            assertThat(row.getCategoryId()).isEqualTo(category.getId());
                            assertThat(row.getPayee()).isEqualTo("Market");
                            assertThat(row.getDescription()).isEqualTo("Refund adjustment");
                            assertThat(row.getNotes()).isEqualTo("Receipt 42");
                        });
        // The bank can edit the note even without supplying an entry_reference.
        ((ObjectNode) response.at("/transactions/0")).remove("note");
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(connection().lastCount()).isZero();
    }

    private Long otherOwner() {
        userService.registerUser(
                UserRegistrationRequest.builder()
                        .username("otherbankuser")
                        .email("otherbankuser@example.com")
                        .password("Password456!")
                        .masterPassword("Master456!")
                        .skipSeeding(true)
                        .build());
        return users.findByUsername("otherbankuser").orElseThrow().getId();
    }

    private Institution institution(String name, String country) {
        return institutions.save(
                Institution.builder().name(name).country(country).userId(owner).build());
    }

    private Long institutionId(BankApi.Account remote) {
        return accountService.getAccountById(remote.accountId(), owner).getInstitution().getId();
    }

    private ObjectNode multipleBanks() throws Exception {
        ObjectNode response = (ObjectNode) snapshot();
        ArrayNode rows = (ArrayNode) response.path("accounts");
        ((ObjectNode) rows.get(0)).putObject("org").put("name", "credit-du-nord");
        response.putArray("connections")
                .addObject()
                .put("conn_id", "login")
                .put("name", "My personal login")
                .put("org_name", "North Bank");
        ObjectNode second =
                rows.addObject()
                        .put("id", "reserve")
                        .put("name", "Savings")
                        .put("currency", "EUR")
                        .put("conn_id", "login");
        second.putArray("transactions").add(rows.get(0).at("/transactions/0"));
        rows.addObject()
                .put("id", "empty")
                .put("name", "Empty")
                .put("currency", "EUR")
                .putObject("org")
                .put("name", "North Bank");
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(response);
        return response;
    }

    private void linkPair(Long id, boolean autoAdd) {
        sync.select(
                owner,
                id,
                new BankApi.Mapping(
                        connection().accounts().stream()
                                .limit(2)
                                .map(
                                        row ->
                                                new BankApi.Selection(
                                                        row.key(),
                                                        null,
                                                        row.name(),
                                                        row.type(),
                                                        today.minusDays(30)))
                                .toList(),
                        autoAdd));
    }

    private String syncedThrough(Long account) {
        return jdbc.queryForObject(
                "SELECT synced_through FROM bank_account_links WHERE account_id=?",
                String.class,
                account);
    }

    @Test
    void mappingAndSingleAccountSyncUseTheSameReportingDayAsTheDatePicker() {
        Long id = connect();
        String remote = connection().accounts().getFirst().key();
        Clock tokyo =
                Clock.fixed(today.atTime(22, 0).toInstant(ZoneOffset.UTC), ZoneId.of("Asia/Tokyo"));
        try (ReportingClock.Scope ignored = ReportingClock.use(tokyo)) {
            LocalDate localDay = today.plusDays(1);
            sync.select(
                    owner,
                    id,
                    new BankApi.Mapping(
                            List.of(
                                    new BankApi.Selection(
                                            remote, null, "Wallet", null, localDay))));
            Long account = connection().accounts().getFirst().accountId();
            assertThat(syncedThrough(account)).isEqualTo(localDay.toString());
            try (ReportingClock.Scope nextDay =
                    ReportingClock.use(Clock.offset(tokyo, Duration.ofDays(1)))) {
                sync.syncAccount(owner, id, remote);
                assertThat(syncedThrough(account)).isEqualTo(localDay.plusDays(1).toString());
            }
        }
    }

    @Test
    void manualAccountSyncOnlyReadsAndStagesTheChosenLinkAndKeepsDailySyncDue() throws Exception {
        ObjectNode response = multipleBanks();
        Long id = connect();
        linkPair(id, false);
        BankApi.Connection before = connection();
        BankApi.Account first = before.accounts().getFirst();
        BankApi.Account selected = before.accounts().get(1);
        BankConnection due = connections.findById(id).orElseThrow();
        due.setDaily(true);
        due.setLastAttempt(LocalDateTime.now(ZoneOffset.UTC).minusDays(2));
        connections.save(due);
        jdbc.update(
                "UPDATE bank_account_links SET synced_through=? WHERE connection_id=?",
                day.toString(),
                id);
        // Simulate a bridge that ignores the account parameter and returns fresh data for both.
        ((ObjectNode) response.at("/accounts/0")).put("balance", "801.03");
        ((ObjectNode) response.at("/accounts/1")).put("balance", "18.25");
        for (int i = 0; i < 2; i++) {
            ((ArrayNode) response.at("/accounts/" + i + "/transactions"))
                    .addObject()
                    .put("id", "fresh")
                    .put("amount", "3.25")
                    .put("payee", "Rewards")
                    .put("posted", today.atStartOfDay().toEpochSecond(ZoneOffset.UTC));
        }
        String path = API + "/" + id + "/accounts/" + selected.key() + "/sync";
        mvc.perform(post(path)).andExpect(status().isUnauthorized());
        mvc.perform(
                        post(path)
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey()))
                .andExpect(status().isNoContent());
        EncryptionContext.setKey(key);
        verify(http)
                .json(
                        eq("GET"),
                        eq(
                                URI.create(
                                        "https://api.banksync.io/simplefin/accounts?start-date="
                                                + day.minusDays(7)
                                                        .atStartOfDay()
                                                        .toEpochSecond(ZoneOffset.UTC)
                                                + "&end-date="
                                                + today.plusDays(1)
                                                        .atStartOfDay()
                                                        .toEpochSecond(ZoneOffset.UTC)
                                                + "&extra=1&account=reserve")),
                        anyString(),
                        isNull());
        assertSingleAccountUpdate(before, first, selected);
        sync.syncAccount(owner, id, selected.key());
        assertThat(connection().accounts().get(1).sync().count()).isZero();
        assertThat(sync.list(owner).reviews()).hasSize(3);
        scheduler.daily();
        EncryptionContext.setKey(key);
        assertThat(connection().lastCount()).isOne();
        assertThat(connection().accounts().getFirst().balance()).isEqualByComparingTo("801.03");
        assertThat(connection().accounts().get(1).sync()).isNull();
    }

    private void assertSingleAccountUpdate(
            BankApi.Connection before, BankApi.Account first, BankApi.Account selected) {
        BankApi.Connection after = connection();
        assertThat(after.lastSync()).isEqualTo(before.lastSync());
        assertThat(after.lastCount()).isEqualTo(before.lastCount());
        assertThat(after.problem()).isNull();
        assertThat(after.accounts().getFirst()).isEqualTo(first);
        assertThat(after.accounts().getLast()).isEqualTo(before.accounts().getLast());
        BankApi.Account updated = after.accounts().get(1);
        assertThat(updated.balance()).isEqualByComparingTo("18.25");
        assertThat(updated.sync().count()).isOne();
        assertThat(updated.sync().time()).isNotNull();
        assertThat(updated.sync().problem()).isNull();
        assertThat(syncedThrough(first.accountId())).isEqualTo(day.toString());
        assertThat(syncedThrough(selected.accountId())).isEqualTo(today.toString());
        assertThat(sync.list(owner).reviews())
                .extracting(BankApi.Review::accountId)
                .containsExactlyInAnyOrder(
                        first.accountId(), selected.accountId(), selected.accountId());
        assertThat(connections.findDue(LocalDateTime.now(ZoneOffset.UTC).minusDays(1))).hasSize(1);
    }

    @Test
    void accountSyncRejectsAnotherOwnerUnlinkedUnknownAndPausedTargetsBeforeProviderAccess()
            throws Exception {
        multipleBanks();
        Long id = connect();
        map(id, null);
        String selected = connection().accounts().getFirst().key();
        String other = connection().accounts().get(1).key();
        org.mockito.Mockito.clearInvocations(http);
        assertThatThrownBy(() -> sync.syncAccount(owner + 1, id, selected))
                .isInstanceOf(ResourceNotFoundException.class);
        for (String invalid : List.of(other, "unknown", " ")) {
            assertThatThrownBy(() -> sync.syncAccount(owner, id, invalid))
                    .isInstanceOf(BankSyncException.class)
                    .hasMessage("MAPPING");
        }
        sync.schedule(owner, id, new BankApi.Schedule(false, true));
        assertThatThrownBy(() -> sync.syncAccount(owner, id, selected))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("PAUSED");
        org.mockito.Mockito.verifyNoInteractions(http);
    }

    @Test
    void filteredAccountSyncPostsWithRulesAndRetainsOtherAccountsAndReceipts() throws Exception {
        refundRule(RuleActionType.SET_DESCRIPTION, "Account rule");
        multipleBanks();
        Long id = connect();
        linkPair(id, true);
        awaitPosting();
        List<BankApi.Account> before = connection().accounts();
        BankApi.Account selected = before.get(1);
        ObjectNode response = json.createObjectNode();
        ObjectNode reserve =
                response.putArray("accounts")
                        .addObject()
                        .put("id", "reserve")
                        .put("name", "Savings")
                        .put("currency", "EUR")
                        .put("balance", "8.00");
        reserve.putArray("transactions")
                .addObject()
                .put("id", "extra")
                .put("posted", day.atStartOfDay().toEpochSecond(ZoneOffset.UTC))
                .put("payee", "Refund")
                .put("amount", "13.50");
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(response);
        sync.syncAccount(owner, id, selected.key());
        awaitPosting();
        List<BankApi.Account> after = connection().accounts();
        assertThat(after).hasSize(3);
        assertThat(after.getFirst()).isEqualTo(before.getFirst());
        assertThat(after.getLast()).isEqualTo(before.getLast());
        assertThat(after.get(1).sync().count()).isOne();
        assertThat(after.get(1).ledgerBalance()).isEqualByComparingTo("8.00");
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(transactions.findByAccountId(selected.accountId()))
                .hasSize(2)
                .allMatch(Transaction::isBankReviewPending)
                .extracting(Transaction::getNotes)
                .contains("Account rule");
        sync.syncAccount(owner, id, selected.key());
        assertThat(connection().accounts().get(1).sync().count()).isZero();
        assertThat(transactions.findByAccountId(selected.accountId())).hasSize(2);
        sync.unlink(owner, id, selected.key());
        assertThat(connection().accounts().get(1).sync()).isNull();
    }

    @Test
    void failedOrIncompleteAccountReadsKeepTheCursorAndCanRetryWithoutReplacingTheAccountList()
            throws Exception {
        ObjectNode response = multipleBanks();
        Long id = connect();
        linkPair(id, false);
        BankApi.Connection before = connection();
        BankApi.Account first = before.accounts().getFirst();
        jdbc.update(
                "UPDATE bank_account_links SET synced_through=? WHERE account_id=?",
                day.toString(),
                first.accountId());
        ObjectNode partial = response.deepCopy();
        partial.putArray("errors").add("Incomplete");
        ((ObjectNode) partial.at("/accounts/0")).put("balance", "999");
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull()))
                .thenReturn(partial, json.readTree("{\"accounts\":[]}"))
                .thenThrow(new BankSyncException(BankSyncException.Code.RATE_LIMIT))
                .thenReturn(response);
        for (String code : List.of("INCOMPLETE", "MISSING_ACCOUNT", "RATE_LIMIT")) {
            sync.syncAccount(owner, id, first.key());
            BankApi.Connection after = connection();
            assertThat(after.problem()).isNull();
            assertThat(after.lastSync()).isEqualTo(before.lastSync());
            assertThat(after.accounts()).hasSize(3);
            assertThat(after.accounts().getFirst().sync().problem()).isEqualTo(code);
            assertThat(after.accounts().getFirst().balance()).isEqualByComparingTo(first.balance());
            assertThat(after.accounts().get(1)).isEqualTo(before.accounts().get(1));
            assertThat(syncedThrough(first.accountId())).isEqualTo(day.toString());
        }
        sync.syncAccount(owner, id, first.key());
        assertThat(connection().accounts().getFirst().sync().problem()).isNull();
        assertThat(syncedThrough(first.accountId())).isEqualTo(today.toString());
    }

    @Test
    void mapsEachBridgeAccountAndPreservesReviewCountsAcrossSyncs() throws Exception {
        Institution existing = institution("Crédit du Nord", "FR");
        multipleBanks();
        Long id = connect();
        List<BankApi.Account> rows = connection().accounts();
        assertThat(rows.getFirst().institution().id()).isEqualTo(existing.getId());
        assertThat(rows.get(1).institution())
                .isEqualTo(new BankApi.InstitutionMatch(null, "North Bank", null, false));
        assertThat(rows.getLast().institution()).isEqualTo(rows.get(1).institution());
        sync.select(
                owner,
                id,
                new BankApi.Mapping(
                        rows.stream()
                                .map(
                                        row ->
                                                new BankApi.Selection(
                                                        row.key(),
                                                        null,
                                                        row.name(),
                                                        row.type(),
                                                        day))
                                .toList()));

        BankApi.Connection result = connection();
        assertThat(result.lastCount()).isEqualTo(3);
        assertThat(sync.list(owner).reviews())
                .extracting(BankApi.Review::count)
                .containsExactly(2, 1);
        assertThat(institutionId(result.accounts().getFirst())).isEqualTo(existing.getId());
        Long newId = institutionId(result.accounts().get(1));
        assertThat(institutionId(result.accounts().getLast())).isEqualTo(newId);
        assertThat(institutions.findByIsSystemFalseAndUserIdOrderByNameAsc(owner))
                .extracting(Institution::getName)
                .containsExactlyInAnyOrder("Crédit du Nord", "North Bank");
        assertThat(institutions.findById(newId).orElseThrow().getUserId()).isEqualTo(owner);
        sync.sync(owner, id, false);
        assertThat(connection().lastCount()).isZero();
        assertThat(sync.list(owner).reviews())
                .extracting(BankApi.Review::count)
                .containsExactly(2, 1);
    }

    private Long existingAccount(AccountType type, BigDecimal opening) {
        return accountService
                .createAccount(
                        owner,
                        AccountRequest.builder()
                                .name("Existing")
                                .type(type)
                                .currency("EUR")
                                .openingDate(today.minusDays(30))
                                .initialBalance(opening)
                                .build())
                .getId();
    }

    @ParameterizedTest
    @EnumSource(
            value = AccountType.class,
            names = {"LOCKED_SAVINGS", "OTHER"})
    void syncsNewAndExistingAccountsWithTheChosenType(AccountType type) throws Exception {
        Long existing = existingAccount(type, new BigDecimal("25.00"));
        multipleBanks();
        Long id = connect();
        List<BankApi.Account> rows = connection().accounts();
        BankApi.Selection create =
                new BankApi.Selection(rows.getFirst().key(), null, "New", type, day);
        BankApi.Selection link =
                new BankApi.Selection(rows.get(1).key(), existing, null, null, day);
        sync.select(owner, id, new BankApi.Mapping(List.of(create, link), true));
        awaitPosting();

        List<BankApi.Account> mapped = connection().accounts();
        BankApi.Account created = mapped.getFirst();
        assertThat(created.unavailable()).isFalse();
        assertThat(accountService.getAccountById(created.accountId(), owner).getType())
                .isEqualTo(type);
        assertThat(created.ledgerBalance()).isEqualByComparingTo("100.01");
        assertThat(created.difference()).isZero();
        assertThat(mapped.get(1).unavailable()).isFalse();
        assertThat(mapped.get(1).accountId()).isEqualTo(existing);
        assertThat(mapped.get(1).ledgerBalance()).isEqualByComparingTo("19.50");
        assertThat(accountService.getAccountById(existing, owner).getType()).isEqualTo(type);
        assertThat(sync.list(owner).reviews()).isEmpty();
        sync.sync(owner, id, false);
        assertThat(connection().lastCount()).isZero();
    }

    @ParameterizedTest
    @EnumSource(
            value = AccountType.class,
            names = {"CASH", "CREDIT_CARD", "INVESTMENT"})
    void rejectsUnsupportedTypesForNewAndExistingAccounts(AccountType type) {
        Long existing = existingAccount(type, BigDecimal.ZERO);
        Long id = connect();
        String remote = connection().accounts().getFirst().key();
        BankApi.Selection create = new BankApi.Selection(remote, null, "New", type, day);
        assertThatThrownBy(() -> sync.select(owner, id, new BankApi.Mapping(List.of(create))))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("MAPPING");
        assertThatThrownBy(() -> map(id, existing))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("MAPPING");
        assertThat(connection().accounts().getFirst().accountId()).isNull();
        assertThat(accounts.findByUserId(owner)).hasSize(1);
    }

    @Test
    void leavesExistingAccountsAloneAndHonorsExplicitInstitutionChoicesForNewOnes()
            throws Exception {
        Institution existing = institution("Current Bank", "FR");
        Institution selected = institution("Chosen Bank", "FR");
        Long account =
                accountService
                        .createAccount(
                                owner,
                                AccountRequest.builder()
                                        .name("Existing")
                                        .type(AccountType.CHECKING)
                                        .currency("EUR")
                                        .openingDate(day)
                                        .initialBalance(BigDecimal.ZERO)
                                        .institutionId(existing.getId())
                                        .build())
                        .getId();
        multipleBanks();
        Long id = connect();
        List<BankApi.Account> rows = connection().accounts();
        Long chosen = selected.getId();
        BankApi.Selection current =
                new BankApi.Selection(
                        rows.getFirst().key(), account, null, null, day, chosen, false);
        BankApi.Selection reserve =
                new BankApi.Selection(rows.get(1).key(), null, "Reserve", null, day, chosen, false);
        BankApi.Selection empty =
                new BankApi.Selection(rows.getLast().key(), null, "Empty", null, day, null, true);
        sync.select(owner, id, new BankApi.Mapping(List.of(current, reserve, empty)));
        List<BankApi.Account> mapped = connection().accounts();
        assertThat(institutionId(mapped.getFirst())).isEqualTo(existing.getId());
        assertThat(institutionId(mapped.get(1))).isEqualTo(selected.getId());
        assertThat(
                        accountService
                                .getAccountById(mapped.getLast().accountId(), owner)
                                .getInstitution())
                .isNull();
        assertThat(institutions.findByIsSystemFalseAndUserIdOrderByNameAsc(owner)).hasSize(2);
    }

    @Test
    void privateInstitutionsAreNeitherSuggestedNorAssignableAcrossUsers() throws Exception {
        Long other = otherOwner();
        EncryptionContext.setKey(key);
        Institution foreign =
                institutions.save(Institution.builder().name("North Bank").userId(other).build());
        multipleBanks();
        Long id = connect();
        List<BankApi.Account> rows = connection().accounts();
        assertThat(rows.get(1).institution().id()).isNull();
        BankApi.Selection create =
                new BankApi.Selection(rows.getFirst().key(), null, "Checking", null, day);
        BankApi.Selection unauthorized =
                new BankApi.Selection(
                        rows.get(1).key(), null, "Savings", null, day, foreign.getId(), false);
        BankApi.Mapping mapping = new BankApi.Mapping(List.of(create, unauthorized));
        assertThatThrownBy(() -> sync.select(owner, id, mapping))
                .isInstanceOf(InstitutionNotFoundException.class);
        assertThat(connection().accounts()).allMatch(row -> row.accountId() == null);
        assertThat(institutions.findByIsSystemFalseAndUserIdOrderByNameAsc(owner)).isEmpty();
        assertThat(accounts.findByUserId(owner)).isEmpty();
    }

    @Test
    void resolvesDirectBanksByCountryWithoutGuessingAmongNamesOrUsingTheBridge() {
        Long id = connect();
        assertThat(connection().accounts().getFirst().institution()).isNull();
        BankState state = new BankState();
        state.provider = BankConnection.Provider.ENABLE_BANKING;
        state.name = "Bank of Europe";
        state.country = "FR";
        BankState.Remote bank =
                new BankState.Remote("key", "id", "Checking", "EUR", AccountType.CHECKING, null);
        institution(state.name, "DE");
        Institution local = institution(state.name, "FR");
        BankInstitutions directory = new BankInstitutions(institutions, owner);
        assertThat(directory.suggest(state, bank).id()).isEqualTo(local.getId());
        state.country = "BE";
        assertThat(directory.suggest(state, bank))
                .isEqualTo(new BankApi.InstitutionMatch(null, state.name, "BE", false));
        state.country = null;
        state.provider = BankConnection.Provider.SOPHTRON;
        assertThat(directory.suggest(state, bank).ambiguous()).isTrue();
        assertThat(
                        directory.resolve(
                                state,
                                bank,
                                new BankApi.Selection(bank.key(), null, "Checking", null, day)))
                .isNull();
        map(id, null);
        Long ledgerId = connection().accounts().getFirst().accountId();
        assertThat(accountService.getAccountById(ledgerId, owner).getInstitution()).isNull();
    }

    @Test
    void firstApprovalReconstructsTheOpeningOnceFromOriginalBookedAmounts() throws Exception {
        Long id = connect();
        ObjectNode response = (ObjectNode) snapshot();
        ObjectNode bank = (ObjectNode) response.at("/accounts/0");
        bank.put("balance", "113845.51")
                .put(
                        "balance-date",
                        today.plusDays(1).atStartOfDay().toEpochSecond(ZoneOffset.UTC));
        ArrayNode booked = (ArrayNode) bank.path("transactions");
        ((ObjectNode) booked.get(0)).put("amount", "-3934.00");
        ((ObjectNode) booked.get(1)).put("amount", "3920.00");
        booked.add(booked.get(0).deepCopy());
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(response);
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        Long account = batch.accountId();
        assertThat(batch.count()).isEqualTo(2);
        JsonNode opening = opening(batch);
        assertThat(opening.path("date").asText()).isEqualTo(today.minusDays(30).toString());
        assertThat(opening.path("reported").asText()).isEqualTo("113845.51");
        assertThat(opening.path("net").asText()).isEqualTo("-14.00");
        assertThat(opening.path("estimate").asText()).isEqualTo("113859.51");
        List<ImportedTransaction> rows = imports.reviewTransactions(batch.id(), owner);
        rows.getFirst().setMemo("Checked");
        imports.updateParsedTransactions(batch.id(), rows, owner);
        assertThat(accounts.findById(account).orElseThrow().getOpeningBalance()).isZero();
        assertThat(transactions.findByAccountId(account)).isEmpty();
        sync.sync(owner, id, false);
        assertThat(opening(batch)).isEqualTo(opening);
        imports.confirmImport(batch.id(), owner, account, Map.of(), true);
        assertThat(accounts.findById(account).orElseThrow().getOpeningBalance())
                .isEqualByComparingTo("113859.51");
        assertThat(connection().accounts().getFirst().difference()).isZero();
        assertThat(transactions.findByAccountId(account)).hasSize(2);

        bank.put("balance", "120000.00");
        booked.addObject()
                .put("id", "later")
                .put("posted", today.atStartOfDay().toEpochSecond(ZoneOffset.UTC))
                .put("amount", "2.01");
        sync.sync(owner, id, false);
        BankApi.Review later = sync.list(owner).reviews().getFirst();
        assertThat(opening(later).isMissingNode()).isTrue();
        imports.confirmImport(later.id(), owner, account, Map.of(), true);
        assertThat(accounts.findById(account).orElseThrow().getOpeningBalance())
                .isEqualByComparingTo("113859.51");
        assertThat(connection().accounts().getFirst().ledgerBalance())
                .isEqualByComparingTo("113847.52");
        assertThat(transactions.findByAccountId(account)).hasSize(3);
    }

    private JsonNode opening(BankApi.Review batch) throws Exception {
        return json.readTree(sessions.findById(batch.id()).orElseThrow().getMetadata())
                .path("bankOpening");
    }

    @Test
    void editingOrRemovingAmountsDoesNotSilentlyChangeTheOpening() throws Exception {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        ImportedTransaction bakery = imports.reviewTransactions(batch.id(), owner).getFirst();
        bakery.setAmount(new BigDecimal("-6.00"));
        imports.updateParsedTransactions(batch.id(), List.of(bakery), owner);
        assertThat(opening(batch).path("estimate").asText()).isEqualTo("95.48");
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        assertThat(connection().accounts().getFirst().ledgerBalance())
                .isEqualByComparingTo("89.48");
        assertThat(connection().accounts().getFirst().difference()).isEqualByComparingTo("10.53");
    }

    @Test
    void savedOpeningOverrideSurvivesAnotherSyncAndApproval() throws Exception {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        ImportReviewRequest saved = new ImportReviewRequest();
        saved.setTransactions(imports.reviewTransactions(batch.id(), owner));
        saved.setBankOpeningBalance("-10.123456789012345678");
        imports.updateReview(batch.id(), saved, owner);
        sync.sync(owner, id, false);
        assertThat(connection().accounts().getFirst().ledgerBalance()).isZero();
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        assertThat(accounts.findById(batch.accountId()).orElseThrow().getOpeningBalance())
                .isEqualByComparingTo("-10.123456789012345678");
        assertThat(connection().accounts().getFirst().ledgerBalance())
                .isEqualByComparingTo("-5.593456789012345678");
    }

    @ParameterizedTest
    @EnumSource(
            value = AccountType.class,
            names = {"CHECKING", "SAVINGS", "LOCKED_SAVINGS", "OTHER"})
    void noSuggestionForPreexistingEmptyLedgerAndCannotForgeOne(AccountType type) throws Exception {
        Long account = existingAccount(type, BigDecimal.ZERO);
        Long id = connect();
        map(id, account);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        assertThat(opening(batch).isMissingNode()).isTrue();
        ImportReviewRequest forged = new ImportReviewRequest();
        forged.setTransactions(imports.reviewTransactions(batch.id(), owner));
        forged.setBankOpeningBalance("123");
        assertThatThrownBy(() -> imports.updateReview(batch.id(), forged, owner))
                .isInstanceOf(BankSyncException.class);
        imports.confirmImport(batch.id(), owner, account, Map.of(), true);
        assertThat(connection().accounts().getFirst().canReviewOpening()).isFalse();
        assertThat(connection().accounts().getFirst().ledgerBalance()).isEqualByComparingTo("4.53");
    }

    @Test
    void legacyLinkRequiresExplicitReviewAndNeverReimportsOrAddsIncome() throws Exception {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        ImportReviewRequest review = new ImportReviewRequest();
        review.setTransactions(imports.reviewTransactions(batch.id(), owner));
        review.setBankOpeningBalance("0");
        imports.updateReview(batch.id(), review, owner);
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        assertThat(connection().accounts().getFirst().canReviewOpening()).isFalse();
        jdbc.update("UPDATE bank_account_links SET opening_pending=NULL WHERE connection_id=?", id);
        sync.sync(owner, id, false);
        BankApi.Account old = connection().accounts().getFirst();
        assertThat(old.canReviewOpening()).isTrue();
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(old.ledgerBalance()).isEqualByComparingTo("4.53");
        assertThatThrownBy(() -> sync.reviewOpening(owner + 1, id, old.key()))
                .isInstanceOf(ResourceNotFoundException.class);
        Long draft = sync.reviewOpening(owner, id, old.key());
        assertThatThrownBy(() -> sync.reviewOpening(owner, id, old.key()))
                .isInstanceOf(BankSyncException.class);
        assertThat(connection().accounts().getFirst().canReviewOpening()).isFalse();
        assertThat(imports.reviewTransactions(draft, owner)).isEmpty();
        assertThat(opening(sync.list(owner).reviews().getFirst()).path("estimate").asText())
                .isEqualTo("95.48");
        assertThat(connection().accounts().getFirst().ledgerBalance()).isEqualByComparingTo("4.53");
        imports.updateParsedTransactions(draft, List.of(), owner);
        imports.confirmImport(draft, owner, batch.accountId(), Map.of(), true);
        assertThat(connection().accounts().getFirst().difference()).isZero();
        assertThat(transactions.findByAccountId(batch.accountId())).hasSize(2);
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews()).isEmpty();
    }

    @Test
    void aStaleProposalCannotOverwriteLaterActivity() {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        var target = accounts.findById(batch.accountId()).orElseThrow();
        target.setBalance(BigDecimal.TEN);
        target.setOpeningBalance(BigDecimal.TEN);
        accounts.save(target);
        assertThatThrownBy(
                        () ->
                                imports.confirmImport(
                                        batch.id(), owner, batch.accountId(), Map.of(), true))
                .isInstanceOf(BankSyncException.class);
        assertThat(transactions.findByAccountId(batch.accountId())).isEmpty();
        assertThat(connection().accounts().getFirst().ledgerBalance()).isEqualByComparingTo("10");
    }

    @Test
    void undoAndRedoRestoreTheOpeningAndTransactionsTogether() {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        imports.markImporting(batch.id(), owner);
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        Long action =
                history.getHistory(owner, EntityType.IMPORT, null, PageRequest.of(0, 1))
                        .getContent()
                        .getFirst()
                        .getId();
        history.reverse(action, owner, false);
        assertThat(connection().accounts().getFirst().ledgerBalance()).isZero();
        assertThat(accounts.findById(batch.accountId()).orElseThrow().getOpeningBalance()).isZero();
        assertThat(transactions.findByAccountId(batch.accountId())).isEmpty();
        assertThat(sync.list(owner).reviews()).containsExactly(batch);
        history.reverse(action, owner, true);
        assertThat(connection().accounts().getFirst().difference()).isZero();
        assertThat(accounts.findById(batch.accountId()).orElseThrow().getOpeningBalance())
                .isEqualByComparingTo("95.48");
        assertThat(transactions.findByAccountId(batch.accountId())).hasSize(2);
        assertThat(sync.list(owner).reviews()).isEmpty();
    }

    @Test
    void dismissingTheFirstBatchNeverPostsAnOpeningOrRepeatsIt() throws Exception {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        imports.cancelImport(batch.id(), owner);
        JsonNode bank = snapshot();
        ((ArrayNode) bank.at("/accounts/0/transactions"))
                .addObject()
                .put("id", "later")
                .put("posted", today.atStartOfDay().toEpochSecond(ZoneOffset.UTC))
                .put("amount", "3");
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(bank);
        sync.sync(owner, id, false);
        BankApi.Review second = sync.list(owner).reviews().getFirst();
        assertThat(second.count()).isEqualTo(1);
        assertThat(opening(second).isMissingNode()).isTrue();
        assertThat(connection().accounts().getFirst().ledgerBalance()).isZero();
        assertThat(transactions.findByAccountId(batch.accountId())).isEmpty();
    }

    @Test
    void missingOrStaleBalancesDoNotStopOrdinaryTransactionReview() throws Exception {
        for (boolean missing : List.of(true, false)) {
            Long id = connect();
            JsonNode result = snapshot();
            ObjectNode bank = (ObjectNode) result.at("/accounts/0");
            if (missing) bank.remove("balance");
            else
                bank.put(
                        "balance-date",
                        day.minusDays(1).atStartOfDay().toEpochSecond(ZoneOffset.UTC));
            when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(result);
            map(id, null);
            BankApi.Review batch = sync.list(owner).reviews().getFirst();
            assertThat(opening(batch).isMissingNode()).isTrue();
            imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
            assertThat(connection().accounts().getFirst().ledgerBalance())
                    .isEqualByComparingTo("4.53");
            sync.disconnect(owner, id);
        }
    }

    @Test
    void existingCsvReviewEditRepeatAndDisconnect() throws Exception {
        Long account =
                accountService
                        .createAccount(
                                owner,
                                AccountRequest.builder()
                                        .name("Current")
                                        .initialBalance(BigDecimal.ZERO)
                                        .currency("EUR")
                                        .type(AccountType.CHECKING)
                                        .build())
                        .getId();
        existingCsv(account);
        Long id = connect();
        map(id, account);
        assertThat(connection().lastCount()).isEqualTo(2);
        assertThat(connection().accounts().getFirst().earliest()).isEqualTo(day);
        assertThat(transactions.findByAccountId(account)).hasSize(1);
        Long review = sync.list(owner).reviews().getFirst().id();
        List<ImportedTransaction> rows = imports.reviewTransactions(review, owner);
        assertThat(rows).hasSize(2);
        assertThat(rows.getFirst().isPotentialDuplicate()).isTrue();
        assertThat(rows.getLast().isPotentialDuplicate()).isFalse();
        rows.getLast().setPayee("Edited merchant");
        rows.getLast().setMemo("Reviewed");
        rows.getLast().setAmount(new BigDecimal("11.00"));
        rows.getLast().setTransactionDate(day.plusDays(1));
        imports.updateParsedTransactions(review, rows, owner);
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews()).hasSize(1);
        assertThat(imports.reviewTransactions(review, owner).getLast().getPayee())
                .isEqualTo("Edited merchant");
        ImportSession approved = imports.confirmImport(review, owner, account, Map.of(), true);
        assertThat(approved.getImportedCount()).isOne();
        assertThat(approved.getDuplicateCount()).isOne();
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(connection().lastCount()).isZero();
        assertThat(connection().accounts().getFirst().difference()).isEqualByComparingTo("94.51");
        assertThat(accounts.findById(account).orElseThrow().getOpeningBalance())
                .isEqualByComparingTo("0");
        sync.disconnect(owner, id);
        assertThat(sync.list(owner).connections()).isEmpty();
        List<Transaction> posted = transactions.findByAccountId(account);
        assertThat(posted)
                .hasSize(2)
                .extracting(Transaction::getNotes)
                .containsExactlyInAnyOrder("Reviewed", "Keep this note");
        Transaction bank =
                posted.stream().filter(Transaction::isBankSynced).findFirst().orElseThrow();
        assertThat(bank.getPayee()).isEqualTo("Edited merchant");
        assertThat(bank.getAmount()).isEqualByComparingTo("11.00");
        assertThat(mapper.toResponse(bank).isBankSynced()).isTrue();
        assertThat(mapper.toResponse(bank).isBankReviewPending()).isFalse();
        assertThat(sync.list(owner).unconfirmedByAccount()).isEmpty();
        String filtered =
                mvc.perform(
                                get("/api/v1/transactions/search")
                                        .param("bankSynced", "true")
                                        .header("Authorization", "Bearer " + login.getToken())
                                        .header("X-Encryption-Session", login.getEncryptionKey()))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(json.readTree(filtered).path("content")).hasSize(1);
        assertThat(json.readTree(filtered).path("content").get(0).path("bankSynced").asBoolean())
                .isTrue();
        EncryptionContext.setKey(key);
        Long reconnect = connect();
        map(reconnect, account);
        assertThat(sync.list(owner).reviews()).isEmpty();
    }

    @Test
    void portableRestoreKeepsEditsAndRemovedRowsButNeverGrantsBankAccess(@TempDir Path temp)
            throws Exception {
        try (Connection db = jdbc.getDataSource().getConnection()) {
            assumeTrue(db.getMetaData().getDatabaseProductName().equals("SQLite"));
        }
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        ImportedTransaction edited = imports.reviewTransactions(batch.id(), owner).getFirst();
        edited.setMemo("Edited before backup");
        imports.updateParsedTransactions(batch.id(), List.of(edited), owner);
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        Path backup = temp.resolve("ledger.db");
        backups.write(owner, backup);
        try (Connection archive = java.sql.DriverManager.getConnection("jdbc:sqlite:" + backup);
                java.sql.Statement statement = archive.createStatement();
                java.sql.ResultSet result =
                        statement.executeQuery(
                                "SELECT name FROM sqlite_master WHERE name IN ('bank_connections','bank_account_links')")) {
            assertThat(result.next()).isFalse();
        }
        backups.restore(owner, backup, "Master123!");
        EncryptionContext.setKey(key);
        assertThat(sync.list(owner).connections()).isEmpty();
        Long restored = accounts.findByUserId(owner).getFirst().getId();
        assertThat(restored).isNotEqualTo(batch.accountId());
        map(connect(), restored);
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(transactions.findByAccountId(restored))
                .extracting(Transaction::getNotes)
                .containsExactly("Edited before backup");
    }

    @Test
    void encryptedPayloadOwnerAndRowIntegrity() {
        Long id = connect();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT payload FROM bank_connections WHERE id=?",
                                String.class,
                                id))
                .doesNotContain("permanent-secret", "Everyday", "BankSync", "acct");
        assertThatThrownBy(() -> sync.sync(owner + 1, id, false))
                .isInstanceOf(ResourceNotFoundException.class);
        assertThat(sync.list(owner + 1).connections()).isEmpty();
        map(id, null);
        Long review = sync.list(owner).reviews().getFirst().id();
        Long account = sync.list(owner).reviews().getFirst().accountId();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT metadata FROM import_sessions WHERE id=?",
                                String.class,
                                review))
                .doesNotContain("Shoes", "Refund", "Bakery");
        assertThatThrownBy(() -> imports.updateAccount(review, account + 1, owner))
                .isInstanceOf(RuntimeException.class);
        List<ImportedTransaction> rows = imports.reviewTransactions(review, owner);
        rows.getFirst().setReferenceNumber(rows.getLast().getReferenceNumber());
        assertThatThrownBy(() -> imports.updateParsedTransactions(review, rows, owner))
                .isInstanceOf(BankSyncException.class);
        sync.disconnect(owner, id);
        assertThat(sync.list(owner).reviews()).hasSize(1);
        assertThat(accounts.findById(account)).isPresent();
    }

    private void refundRule(RuleActionType type, String value) {
        rules.createRule(
                owner,
                TransactionRuleRequest.builder()
                        .name("Bank refunds")
                        .conditions(
                                List.of(
                                        TransactionRuleRequest.ConditionRequest.builder()
                                                .field(RuleConditionField.DESCRIPTION)
                                                .operator(RuleConditionOperator.CONTAINS)
                                                .value("Refund")
                                                .build()))
                        .actions(
                                List.of(
                                        TransactionRuleRequest.ActionRequest.builder()
                                                .actionType(type)
                                                .actionValue(value)
                                                .build()))
                        .build());
    }

    @Test
    void rulesSuggestAMemoOnceAndLaterChangesNeverReplaceTheReviewedValue() {
        refundRule(RuleActionType.SET_DESCRIPTION, "Bank rule");
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        List<ImportedTransaction> rows = imports.reviewTransactions(batch.id(), owner);
        assertThat(rows.getLast().getMemo()).isEqualTo("Bank rule");
        rows.getLast().setMemo("User correction");
        imports.updateParsedTransactions(batch.id(), rows, owner);
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(transactions.findByAccountId(batch.accountId()))
                .extracting(Transaction::getNotes)
                .contains("User correction")
                .doesNotContain("Bank rule");
    }

    @Test
    void automaticPostingAppliesRulesBeforeCategorizingTheRemainingRowsOnce() {
        Category purchases =
                categories.save(Category.builder().userId(owner).name("Dining").build());
        Category refunds =
                categories.save(Category.builder().userId(owner).name("Reimbursements").build());
        refundRule(RuleActionType.SET_CATEGORY, "Reimbursements");
        when(ai.isAvailable()).thenReturn(Mono.just(true));
        when(ai.sendStructuredPrompt(anyString(), anyString(), any()))
                .thenReturn(
                        Mono.just(
                                """
                {"results":[{"index":1,"category":"Dining"}]}
                """));
        map(connect(), null, true);
        awaitPosting();
        Long account = connection().accounts().getFirst().accountId();
        assertThat(transactions.findByAccountId(account))
                .hasSize(2)
                .allMatch(Transaction::isBankReviewPending)
                .extracting(Transaction::getCategoryId)
                .containsExactlyInAnyOrder(purchases.getId(), refunds.getId());
        verify(ai).sendStructuredPrompt(anyString(), anyString(), any());
    }

    @Test
    void automaticFirstSyncPostsRulesAndOpeningAndConfirmationOnlyClearsTheBadge()
            throws Exception {
        refundRule(RuleActionType.SET_DESCRIPTION, "Bank rule");
        Long id = connect();
        assertThat(connection().autoAdd()).isFalse();
        map(id, null, true);
        awaitPosting();
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(connection().autoAdd()).isTrue();
        BankApi.Account linked = connection().accounts().getFirst();
        Long account = linked.accountId();
        assertThat(linked.ledgerBalance()).isEqualByComparingTo("100.01");
        assertThat(accounts.findById(account).orElseThrow().getOpeningBalance())
                .isEqualByComparingTo("95.48");
        List<Transaction> posted = transactions.findByAccountId(account);
        assertThat(posted)
                .hasSize(2)
                .allMatch(Transaction::isBankSynced)
                .allMatch(Transaction::isBankReviewPending)
                .extracting(Transaction::getNotes)
                .contains("Bank rule");
        List<Long> ids = posted.stream().map(Transaction::getId).toList();
        Long other = otherOwner();
        ledger.confirmBankSync(other, ids);
        EncryptionContext.setKey(key);
        assertThat(sync.list(owner).unconfirmedByAccount()).containsEntry(account, 2L);

        mvc.perform(
                        post("/api/v1/transactions/confirm-bank-sync")
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(
                                        json.writeValueAsBytes(
                                                Map.of("ids", List.of(ids.getFirst())))))
                .andExpect(status().isNoContent());
        String result =
                mvc.perform(
                                get("/api/v1/transactions/search")
                                        .param("bankReviewPending", "true")
                                        .header("Authorization", "Bearer " + login.getToken())
                                        .header("X-Encryption-Session", login.getEncryptionKey()))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        JsonNode pending = json.readTree(result).path("content");
        assertThat(pending).hasSize(1);
        assertThat(pending.get(0).path("id").asLong()).isEqualTo(ids.getLast());
        assertThat(pending.get(0).path("bankReviewPending").asBoolean()).isTrue();
        EncryptionContext.setKey(key);
        assertThat(sync.list(owner).unconfirmedByAccount()).containsEntry(account, 1L);
        Long action =
                history.getHistory(owner, EntityType.TRANSACTION, null, PageRequest.of(0, 1))
                        .getContent()
                        .getFirst()
                        .getId();
        history.reverse(action, owner, false);
        assertThat(sync.list(owner).unconfirmedByAccount()).containsEntry(account, 2L);
        history.reverse(action, owner, true);
        assertThat(sync.list(owner).unconfirmedByAccount()).containsEntry(account, 1L);
        sync.schedule(owner, id, new BankApi.Schedule(true, false));
        assertThat(connection().autoAdd()).isTrue();
        ledger.confirmBankSync(owner, ids);
        sync.sync(owner, id, false);
        assertThat(connection().lastCount()).isZero();
        assertThat(sync.list(owner).unconfirmedByAccount()).isEmpty();
        assertThat(transactions.findByAccountId(account))
                .hasSize(2)
                .allMatch(Transaction::isBankSynced)
                .noneMatch(Transaction::isBankReviewPending);
        assertThat(connection().accounts().getFirst().ledgerBalance())
                .isEqualByComparingTo("100.01");
    }

    private List<ObjectNode> postedRows(Long account) throws Exception {
        String body =
                mvc.perform(
                                get("/api/v1/transactions/search")
                                        .param("bankReviewPending", "true")
                                        .param("accountId", account.toString())
                                        .param("sort", "id,asc")
                                        .header("Authorization", "Bearer " + login.getToken())
                                        .header("X-Encryption-Session", login.getEncryptionKey()))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        EncryptionContext.setKey(key);
        List<ObjectNode> result = new java.util.ArrayList<>();
        for (JsonNode row : json.readTree(body).path("content")) {
            assertThat(row.path("bankReviewPending").asBoolean()).isTrue();
            assertThat(row.path("bankSynced").asBoolean()).isTrue();
            result.add(((ObjectNode) row).retain("id", "accountId", "updatedAt"));
        }
        return result;
    }

    private void savePosted(int statusCode, ObjectNode... rows) throws Exception {
        mvc.perform(
                        post(API + "/posted-review")
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType(MediaType.APPLICATION_JSON)
                                .content(json.writeValueAsBytes(Map.of("rows", rows))))
                .andExpect(status().is(statusCode));
        EncryptionContext.setKey(key);
    }

    private Long saveMetadataForLater(ObjectNode one, Transaction original) throws Exception {
        one.putObject("changes")
                .put("payee", "Edited bakery")
                .put("notes", "Reviewed")
                .put("tags", "work,travel")
                .putObject("category")
                .put("path", "Meals:Lunch");
        savePosted(204, one);
        Transaction edited = transactions.findById(original.getId()).orElseThrow();
        assertThat(edited.getPayee()).isEqualTo("Edited bakery");
        assertThat(edited.getNotes()).isEqualTo("Reviewed");
        assertThat(edited.getTags()).isEqualTo("work,travel");
        assertThat(edited.getDescription()).isEqualTo(original.getDescription());
        assertThat(edited.isBankReviewPending()).isTrue();
        assertThat(edited.getExternalReference()).isEqualTo(original.getExternalReference());
        assertThat(categories.findById(edited.getCategoryId()).orElseThrow().getName())
                .isEqualTo("Lunch");
        assertThat(accounts.findById(original.getAccountId()).orElseThrow().getBalance())
                .isEqualByComparingTo("100.01");
        savePosted(409, one.put("confirm", true));
        return edited.getCategoryId();
    }

    private void confirmFirstWithSplits(List<ObjectNode> rows, Long categoryId) throws Exception {
        ObjectNode one = rows.getFirst().put("confirm", true);
        ArrayNode splits =
                one.putObject("changes")
                        .putObject("booking")
                        .put("date", today.toString())
                        .put("amount", "-8.50")
                        .putArray("splits");
        splits.addObject()
                .put("amount", "3.25")
                .put("description", "Coffee")
                .putObject("category")
                .put("id", categoryId);
        splits.addObject().put("amount", "5.25").put("tags", "shared");
        ObjectNode two = rows.getLast();
        two.putObject("changes").put("description", "Check later");
        savePosted(204, one, two);
        assertThat(transactions.findById(two.path("id").asLong()).orElseThrow().getDescription())
                .isEqualTo("Check later");
    }

    private void assertConfirmedBooking(Transaction original, Long categoryId) {
        Transaction confirmed = transactions.findById(original.getId()).orElseThrow();
        assertThat(confirmed.isBankReviewPending()).isFalse();
        assertThat(confirmed.getAmount()).isEqualByComparingTo("8.50");
        assertThat(confirmed.getDate()).isEqualTo(today);
        assertThat(confirmed.getCategoryId()).isNull();
        assertThat(confirmed.getExternalReference()).isEqualTo(original.getExternalReference());
        assertThat(confirmed.getImportSessionId()).isEqualTo(original.getImportSessionId());
        assertThat(confirmed.getPayee()).isEqualTo("Edited bakery");
        assertThat(confirmed.getNotes()).isEqualTo("Reviewed");
        assertThat(ledger.getSplitsForTransaction(original.getId(), owner))
                .hasSize(2)
                .anySatisfy(
                        line -> {
                            assertThat(line.getCategoryId()).isEqualTo(categoryId);
                            assertThat(line.getAmount()).isEqualByComparingTo("3.25");
                            assertThat(line.getDescription()).isEqualTo("Coffee");
                        })
                .anySatisfy(line -> assertThat(line.getTags()).containsExactly("shared"));
    }

    private void assertBankSplitFilter(Long transactionId) throws Exception {
        String body =
                mvc.perform(
                                get("/api/v1/transactions/search")
                                        .param("bankSynced", "true")
                                        .param("hasSplits", "true")
                                        .header("Authorization", "Bearer " + login.getToken())
                                        .header("X-Encryption-Session", login.getEncryptionKey()))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        EncryptionContext.setKey(key);
        JsonNode matches = json.readTree(body).path("content");
        assertThat(matches).hasSize(1);
        JsonNode payment = matches.get(0);
        assertThat(payment.path("id").asLong()).isEqualTo(transactionId);
        assertThat(payment.hasNonNull("categoryId")).isFalse();
        assertThat(payment.path("splits")).hasSize(2);
    }

    @Test
    void reviewEditsLedgerRowsInPlaceAndOnlyConfirmsSelectedRows() throws Exception {
        Long id = connect();
        map(id, null, true);
        awaitPosting();
        Long account = connection().accounts().getFirst().accountId();
        List<ObjectNode> rows = postedRows(account);
        assertThat(rows).hasSize(2);
        ObjectNode first = rows.getFirst();
        Transaction original = transactions.findById(first.path("id").asLong()).orElseThrow();
        Long categoryId = saveMetadataForLater(first, original);
        confirmFirstWithSplits(postedRows(account), categoryId);
        assertConfirmedBooking(original, categoryId);
        assertBankSplitFilter(original.getId());
        assertThat(postedRows(account)).hasSize(1);
        BigDecimal oldEffect =
                original.getType() == TransactionType.EXPENSE
                        ? original.getAmount().negate()
                        : original.getAmount();
        assertThat(accounts.findById(account).orElseThrow().getBalance())
                .isEqualByComparingTo(
                        new BigDecimal("100.01")
                                .subtract(oldEffect)
                                .subtract(new BigDecimal("8.50")));
        assertThat(accounts.findById(account).orElseThrow().getOpeningBalance())
                .isEqualByComparingTo("95.48");

        Long action =
                history.getHistory(owner, EntityType.TRANSACTION, null, PageRequest.of(0, 1))
                        .getContent()
                        .getFirst()
                        .getId();
        history.reverse(action, owner, false);
        assertThat(postedRows(account)).hasSize(2);
        assertThat(accounts.findById(account).orElseThrow().getBalance())
                .isEqualByComparingTo("100.01");
        history.reverse(action, owner, true);
        sync.sync(owner, id, false);
        assertThat(transactions.findByAccountId(account)).hasSize(2);
        assertThat(connection().lastCount()).isZero();
        sync.disconnect(owner, id);
        savePosted(204, postedRows(account).getFirst().put("confirm", true));
        assertThat(postedRows(account)).isEmpty();
    }

    @Test
    void postedReviewRejectsStaleWrongAccountAndDuplicateRowsAtomically() throws Exception {
        Long connectionId = connect();
        map(connectionId, null, true);
        awaitPosting();
        Long account = connection().accounts().getFirst().accountId();
        List<ObjectNode> rows = postedRows(account);
        ObjectNode first = rows.getFirst().put("confirm", true);
        first.putObject("changes").put("payee", "Must roll back");
        ObjectNode last = rows.getLast().put("confirm", true);
        savePosted(409, first, first);
        savePosted(409, first, last.deepCopy().put("id", Long.MAX_VALUE));
        savePosted(409, first, last.deepCopy().put("accountId", account + 1));
        savePosted(409, first, last.deepCopy().put("updatedAt", "2000-01-01T00:00:00Z"));
        ObjectNode invalid = last.deepCopy();
        invalid.putObject("changes")
                .putObject("booking")
                .put("amount", 0)
                .put("date", today.toString())
                .putArray("splits");
        savePosted(400, first, invalid);
        assertThat(postedRows(account)).hasSize(2);
        savePosted(204, last);
        savePosted(409, first, last);
        assertThat(transactions.findByAccountId(account))
                .noneMatch(row -> "Must roll back".equals(row.getPayee()));
        assertThat(postedRows(account)).hasSize(1);
    }

    @Test
    void postedReviewCannotChangeAnotherUsersRowsOrOverwriteLaterCurrencyLinks() throws Exception {
        Long id = connect();
        map(id, null, true);
        awaitPosting();
        Long account = connection().accounts().getFirst().accountId();
        Transaction linked = transactions.findByAccountId(account).getFirst();
        linked.setOriginalCurrency("USD");
        linked.setOriginalAmount(new BigDecimal("7.50"));
        linked.setConversionRate(new BigDecimal("0.90"));
        linked.setIsReconciled(true);
        transactions.saveAndFlush(linked);
        ObjectNode row =
                postedRows(account).stream()
                        .filter(item -> item.path("id").asLong() == linked.getId())
                        .findFirst()
                        .orElseThrow()
                        .put("confirm", true);
        ObjectNode edit = row.putObject("changes").put("notes", "Travel");

        LoginResponse original = login;
        otherOwner();
        login =
                auth.login(
                        LoginRequest.builder()
                                .username("otherbankuser")
                                .password("Password456!")
                                .masterPassword("Master456!")
                                .build());
        savePosted(409, row);
        login = original;
        assertThat(transactions.findById(linked.getId()).orElseThrow().isBankReviewPending())
                .isTrue();
        edit.putObject("booking")
                .put("date", today.toString())
                .put("amount", "9")
                .putArray("splits");
        savePosted(400, row);
        edit.remove("booking");
        savePosted(204, row);
        Transaction confirmed = transactions.findById(linked.getId()).orElseThrow();
        assertThat(confirmed.isBankReviewPending()).isFalse();
        assertThat(confirmed.getIsReconciled()).isTrue();
        assertThat(confirmed.getNotes()).isEqualTo("Travel");
        assertThat(confirmed.getOriginalCurrency()).isEqualTo("USD");
        assertThat(confirmed.getOriginalAmount()).isEqualByComparingTo("7.50");
        assertThat(confirmed.getConversionRate()).isEqualByComparingTo("0.90");
    }

    @Test
    void automaticSyncSkipsExistingCsvAndRulesAndRetainsReceipts() throws Exception {
        Long account =
                accountService
                        .createAccount(
                                owner,
                                AccountRequest.builder()
                                        .name("Current")
                                        .initialBalance(BigDecimal.ZERO)
                                        .currency("EUR")
                                        .type(AccountType.CHECKING)
                                        .build())
                        .getId();
        existingCsv(account);
        refundRule(RuleActionType.SKIP_TRANSACTION, null);
        Long id = connect();
        sync.schedule(owner, id, new BankApi.Schedule(false, false, true));
        map(id, account);
        awaitPosting();
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(transactions.findByAccountId(account))
                .singleElement()
                .satisfies(row -> assertThat(row.getNotes()).isEqualTo("Keep this note"));
        ImportSession batch =
                sessions.findByAccountIdOrderByCreatedAtDesc(account).stream()
                        .filter(s -> "BANK".equals(s.getFileFormat()))
                        .findFirst()
                        .orElseThrow();
        assertThat(batch.getDuplicateCount()).isOne();
        assertThat(batch.getSkippedCount()).isEqualTo(2);
        sync.sync(owner, id, false);
        assertThat(connection().lastCount()).isZero();
    }

    @Test
    void enablingAutoAddDoesNotSweepSavedReviewsAndDailySyncRespectsTheSetting() throws Exception {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        List<ImportedTransaction> rows = imports.reviewTransactions(batch.id(), owner);
        rows.getFirst().setMemo("My draft");
        imports.updateParsedTransactions(batch.id(), rows, owner);
        sync.schedule(owner, id, new BankApi.Schedule(true, false, true));
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews()).containsExactly(batch);
        assertThat(transactions.findByAccountId(batch.accountId())).isEmpty();
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        JsonNode bank = snapshot();
        ArrayNode reported = (ArrayNode) bank.at("/accounts/0/transactions");
        ObjectNode other = reported.get(0).deepCopy();
        reported.add(other.put("id", "fresh"));
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(bank);
        jdbc.update("UPDATE bank_connections SET last_attempt=NULL WHERE id=?", id);
        scheduler.daily();
        EncryptionContext.setKey(key);
        awaitPosting();
        assertThat(sync.list(owner).unconfirmedByAccount()).containsEntry(batch.accountId(), 1L);
        assertThat(transactions.findByAccountId(batch.accountId()))
                .hasSize(3)
                .extracting(Transaction::getNotes)
                .contains("My draft");
        sync.schedule(owner, id, new BankApi.Schedule(true, false, false));
        reported.add(other.deepCopy().put("id", "back-to-manual"));
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews())
                .singleElement()
                .satisfies(
                        review -> {
                            assertThat(review.count()).isOne();
                            assertThat(review.importing()).isFalse();
                        });
    }

    @Test
    void failedAutomaticJobReleasesDraftWithoutNeedingEncryptionKey() {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        reserveForPosting(batch);
        EncryptionContext.clear();
        executor.startBankSyncImports(owner, List.of(batch.id()));
        EncryptionContext.setKey(key);
        awaitPosting();
        assertThat(sync.list(owner).reviews()).containsExactly(batch);
        assertThat(sessions.findById(batch.id()).orElseThrow().getErrorMessage())
                .isEqualTo("BANK_RETRY");
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        assertThat(transactions.findByAccountId(batch.accountId()))
                .hasSize(2)
                .noneMatch(Transaction::isBankReviewPending);
    }

    private void reserveForPosting(BankApi.Review batch) {
        ImportSession session = imports.markImporting(batch.id(), owner);
        session.setBankPostingUntil(LocalDateTime.now(ZoneOffset.UTC).plusHours(1));
        sessions.saveAndFlush(session);
    }

    @Test
    void interruptedPostingReturnsToManualReviewAndLateWorkerCannotPostIt() {
        map(connect(), null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        reserveForPosting(batch);
        List<ImportedTransaction> rows = imports.prepareBankImport(batch.id(), owner);
        LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);
        scheduler.daily();
        assertThat(sync.list(owner).reviews().getFirst().importing()).isTrue();
        ImportSession interrupted = sessions.findById(batch.id()).orElseThrow();
        interrupted.setBankPostingUntil(now.minusMinutes(1));
        sessions.saveAndFlush(interrupted);
        scheduler.daily();
        assertThat(sync.list(owner).reviews()).containsExactly(batch);
        assertThatThrownBy(() -> imports.confirmBankImport(batch.id(), owner, rows))
                .isInstanceOf(IllegalStateException.class);
        assertThat(transactions.findByAccountId(batch.accountId())).isEmpty();
        imports.markImporting(batch.id(), owner);
        assertThat(sessions.releaseExpiredBankImports(now.plusHours(2))).isZero();
        assertThatThrownBy(() -> imports.confirmBankImport(batch.id(), owner, rows))
                .isInstanceOf(IllegalStateException.class);
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        assertThat(transactions.findByAccountId(batch.accountId()))
                .hasSize(2)
                .noneMatch(Transaction::isBankReviewPending);
    }

    @Test
    void automaticOpeningWithoutTransactionsIsReversibleAndCreatesNoBadge() throws Exception {
        JsonNode bank = snapshot();
        ((ArrayNode) bank.at("/accounts/0/transactions")).removeAll();
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(bank);
        map(connect(), null, true);
        awaitPosting();
        BankApi.Account linked = connection().accounts().getFirst();
        assertThat(linked.ledgerBalance()).isEqualByComparingTo("100.01");
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(sync.list(owner).unconfirmedByAccount()).isEmpty();
        assertThat(transactions.findByAccountId(linked.accountId())).isEmpty();
        Long action =
                history.getHistory(owner, EntityType.IMPORT, null, PageRequest.of(0, 1))
                        .getContent()
                        .getFirst()
                        .getId();
        history.reverse(action, owner, false);
        BankApi.Review draft = sync.list(owner).reviews().getFirst();
        assertThat(draft.importing()).isFalse();
        assertThat(connection().accounts().getFirst().ledgerBalance()).isZero();
        imports.confirmImport(draft.id(), owner, draft.accountId(), Map.of(), true);
        assertThat(connection().accounts().getFirst().difference()).isZero();
    }

    @Test
    void secondPurchaseWithSameDateAndAmountAndUniqueIdIsNewWhileOldRowsStayDismissed()
            throws Exception {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        List<ImportedTransaction> rows = imports.reviewTransactions(batch.id(), owner);
        imports.updateParsedTransactions(batch.id(), List.of(rows.getFirst()), owner);
        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true);
        JsonNode bank = snapshot();
        ArrayNode reported = (ArrayNode) bank.at("/accounts/0/transactions");
        ObjectNode other = reported.get(0).deepCopy();
        other.put("id", "another-purchase");
        reported.add(other);
        reported.add(other.deepCopy());
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull())).thenReturn(bank);
        sync.sync(owner, id, false);
        BankApi.Review second = sync.list(owner).reviews().getFirst();
        assertThat(second.count()).isEqualTo(1);
        ImportedTransaction candidate = imports.reviewTransactions(second.id(), owner).getFirst();
        assertThat(candidate.isPotentialDuplicate()).isFalse();
        assertThat(candidate.getPayee()).isEqualTo("Bakery");
        imports.cancelImport(second.id(), owner);
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(transactions.findByAccountId(batch.accountId())).hasSize(1);
    }

    @Test
    void partialReadKeepsTheOriginalWindowAndDoesNotStageHealthyRowsAgain() throws Exception {
        Long id = connect();
        ObjectNode partial = (ObjectNode) snapshot();
        partial.putArray("errlist").addObject().put("code", "con.auth");
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull()))
                .thenReturn(partial, snapshot());
        map(id, null);
        assertThat(connection().problem()).isEqualTo("INCOMPLETE");
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT synced_through FROM bank_account_links WHERE connection_id=?",
                                String.class,
                                id))
                .isNull();
        sync.sync(owner, id, false);
        assertThat(connection().problem()).isNull();
        assertThat(connection().lastCount()).isEqualTo(2);
        sync.sync(owner, id, false);
        assertThat(connection().lastCount()).isZero();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT synced_through FROM bank_account_links WHERE connection_id=?",
                                String.class,
                                id))
                .isEqualTo(today.toString());
        assertThat(sync.list(owner).reviews())
                .singleElement()
                .extracting(BankApi.Review::count)
                .isEqualTo(2);
    }

    @Test
    void onlySelectedAccountsCanReceiveRowsAndOnlyWhileEligible() {
        Long first = connect();
        map(first, null);
        Long account = connection().accounts().getFirst().accountId();
        Long second = connect();
        assertThatThrownBy(() -> map(second, account)).isInstanceOf(BankSyncException.class);
        sync.schedule(owner, second, new BankApi.Schedule(true, false));
        assertThat(connections.findDue(LocalDateTime.now(ZoneOffset.UTC).plusDays(1))).isEmpty();
        String key = connection().accounts().getFirst().key();
        sync.unlink(owner, first, key);
        assertThat(connection().accounts().getFirst().accountId()).isNull();
        map(second, account);
        assertThat(sync.list(owner).reviews()).hasSize(1);
        assertThat(connections.findDue(LocalDateTime.now(ZoneOffset.UTC).plusDays(1))).hasSize(1);
    }

    @Test
    void failedConfirmationReturnsSavedDraftAndKeepsReceipts() {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        List<ImportedTransaction> rows = imports.reviewTransactions(batch.id(), owner);
        rows.getFirst().setMemo("Keep my changes");
        imports.updateParsedTransactions(batch.id(), rows, owner);
        imports.markImporting(batch.id(), owner);
        imports.markImportFailed(batch.id(), "private failure detail");
        sync.sync(owner, id, false);
        assertThat(sync.list(owner).reviews()).containsExactly(batch);
        ImportSession saved = sessions.findById(batch.id()).orElseThrow();
        assertThat(saved.getErrorMessage()).isEqualTo("BANK_RETRY");
        assertThat(saved.isReadyForReview()).isTrue();
        assertThat(imports.reviewTransactions(batch.id(), owner).getFirst().getMemo())
                .isEqualTo("Keep my changes");
        imports.updateParsedTransactions(batch.id(), rows, owner);
        assertThat(
                        imports.confirmImport(batch.id(), owner, batch.accountId(), Map.of(), true)
                                .getImportedCount())
                .isEqualTo(2);
        assertThat(sync.list(owner).reviews()).isEmpty();
    }

    @Test
    void masterPasswordRotationKeepsTheBankConnectionAndReviewAccessible() {
        Long id = connect();
        map(id, null);
        BankApi.Review batch = sync.list(owner).reviews().getFirst();
        String query = "SELECT payload FROM bank_connections WHERE id=?";
        String previous = jdbc.queryForObject(query, String.class, id);
        String session = userService.updateMasterPassword(owner, "Master123!", "Replacement123!");
        EncryptionContext.setKey(cache.getKeyBySessionToken(session).orElseThrow());
        assertThat(jdbc.queryForObject(query, String.class, id))
                .isNotEqualTo(previous)
                .doesNotContain("permanent-secret", "Everyday");
        sync.sync(owner, id, false);
        assertThat(connection().problem()).isNull();
        assertThat(sync.list(owner).reviews()).containsExactly(batch);
        assertThat(imports.reviewTransactions(batch.id(), owner))
                .extracting(ImportedTransaction::getPayee)
                .containsExactly("Bakery", "Refund");
    }

    private Long connectSophtron() {
        return sync.connect(
                        owner,
                        null,
                        new BankApi.Setup(
                                BankConnection.Provider.SOPHTRON,
                                "test-user",
                                "dGVzdA==",
                                null,
                                "Test Bank",
                                "123",
                                null,
                                "test-login",
                                "test-password",
                                null))
                .id();
    }

    @Test
    void completedSophtronLoginStepKeepsPollingWithoutRewritingTheConnection() throws Exception {
        when(http.json(eq("POST"), any(URI.class), anyString(), any()))
                .thenReturn(
                        json.readTree(
                                "[{\"InstitutionID\":\"123\",\"InstitutionName\":\"Test Bank\"}]"),
                        json.readTree("{\"UserInstitutionID\":\"login-id\",\"JobID\":\"job-id\"}"),
                        json.readTree("{\"LastStep\":\"LogInPanel\",\"LastStatus\":\"Completed\"}"),
                        json.readTree(
                                "{\"LastStep\":\"AccountList\",\"LastStatus\":\"AccountsReady\",\"SuccessFlag\":null}"),
                        json.readTree(
                                "{\"SuccessFlag\":true,\"LastStep\":\"AccountList\",\"LastStatus\":\"Started\"}"),
                        json.readTree(
                                "[{\"AccountID\":\"one\",\"AccountName\":\"Daily\",\"Balance\":1000.00}]"));
        Long id = connectSophtron();
        long version = connections.findById(id).orElseThrow().getVersion();
        BankApi.Reply poll = new BankApi.Reply(null, null, null);
        sync.advance(owner, id, poll);
        sync.advance(owner, id, poll);
        assertThat(connection().polling()).isTrue();
        assertThat(connection().accounts()).isEmpty();
        assertThat(connections.findById(id).orElseThrow().getVersion()).isEqualTo(version);

        sync.advance(owner, id, poll);
        assertThat(connection().polling()).isFalse();
        assertThat(connection().accounts()).hasSize(1);
        assertThat(connection().problem()).isNull();
    }

    @Test
    void successfulSophtronRetryClearsTheErrorWhileTheBankIsStillProcessing() throws Exception {
        when(http.json(eq("POST"), any(URI.class), anyString(), any()))
                .thenReturn(
                        json.readTree(
                                "[{\"InstitutionID\":\"123\",\"InstitutionName\":\"Test Bank\"}]"),
                        json.readTree("{\"UserInstitutionID\":\"login-id\",\"JobID\":\"job-id\"}"))
                .thenThrow(new BankSyncException(BankSyncException.Code.PROVIDER))
                .thenReturn(
                        json.readTree("{\"LastStep\":\"AccountList\",\"LastStatus\":\"Started\"}"));
        Long id = connectSophtron();
        BankApi.Reply poll = new BankApi.Reply(null, null, null);
        assertThatThrownBy(() -> sync.advance(owner, id, poll)).hasMessage("PROVIDER");
        assertThat(connection().problem()).isEqualTo("PROVIDER");

        sync.advance(owner, id, poll);
        assertThat(connection().polling()).isTrue();
        assertThat(connection().problem()).isNull();
    }

    @Test
    void simultaneousSophtronPollsCommitBothAccountLists() throws Exception {
        JsonNode bank =
                json.readTree("[{\"InstitutionID\":\"123\",\"InstitutionName\":\"Test Bank\"}]");
        JsonNode start = json.readTree("{\"UserInstitutionID\":\"login-id\",\"JobID\":\"job-id\"}");
        JsonNode done = json.readTree("{\"SuccessFlag\":true}");
        JsonNode rows =
                json.readTree(
                        "[{\"AccountID\":\"one\",\"AccountName\":\"Daily\",\"BalanceCurrency\":\"EUR\",\"Balance\":250.00}]");
        CyclicBarrier bothReady = new CyclicBarrier(2);
        when(http.json(eq("POST"), any(URI.class), anyString(), any()))
                .thenAnswer(
                        call -> {
                            URI uri = call.getArgument(1);
                            return switch (uri.getPath()) {
                                case "/api/Institution/GetInstitutionByName" -> bank;
                                case "/api/UserInstitution/CreateUserInstitution" -> start;
                                case "/api/Job/GetJobInformationByID" -> done;
                                case "/api/UserInstitution/GetUserInstitutionAccounts" -> {
                                    bothReady.await(5, TimeUnit.SECONDS);
                                    yield rows;
                                }
                                default -> throw new AssertionError(uri.getPath());
                            };
                        });
        Long first = connectSophtron();
        Long second = connectSophtron();
        try (ExecutorService workers = Executors.newFixedThreadPool(2)) {
            Future<?> a = workers.submit(() -> pollAsOwner(first));
            Future<?> b = workers.submit(() -> pollAsOwner(second));
            a.get(10, TimeUnit.SECONDS);
            b.get(10, TimeUnit.SECONDS);
        }
        assertThat(sync.list(owner).connections())
                .hasSize(2)
                .allSatisfy(
                        c -> {
                            assertThat(c.polling()).isFalse();
                            assertThat(c.problem()).isNull();
                            assertThat(c.accounts()).hasSize(1);
                        });
    }

    private void pollAsOwner(Long id) {
        EncryptionContext.setKey(key);
        try {
            sync.advance(owner, id, new BankApi.Reply(null, null, null));
        } finally {
            EncryptionContext.clear();
        }
    }

    @Test
    void sophtronUsesConfirmedCurrencyAfterPollingAndChecksTheNextAccountDetails()
            throws Exception {
        JsonNode bank =
                json.readTree("[{\"InstitutionID\":\"123\",\"InstitutionName\":\"Test Bank\"}]");
        JsonNode start = json.readTree("{\"UserInstitutionID\":\"login-id\",\"JobID\":\"job-id\"}");
        JsonNode done = json.readTree("{\"SuccessFlag\":true}");
        JsonNode rows =
                json.readTree(
                        """
                [{"AccountID":"one","AccountName":"Daily","BalanceCurrency":"$","Balance":50}]
                """);
        JsonNode unknown = json.readTree("{\"AccountID\":\"one\",\"BalanceCurrency\":\"XXX\"}");
        JsonNode transactions =
                json.readTree(
                        """
                [{"TransactionID":"1","Type":"Credit","Amount":50,"PostDate":"%s"}]
                """
                                .formatted(day));
        JsonNode conflict = json.readTree("{\"AccountID\":\"one\",\"BalanceCurrency\":\"USD\"}");
        when(http.json(eq("POST"), any(URI.class), anyString(), any()))
                .thenReturn(
                        bank,
                        start,
                        done,
                        rows,
                        unknown,
                        start,
                        done,
                        rows,
                        unknown,
                        transactions,
                        start,
                        done,
                        rows,
                        conflict);
        BankApi.Reply poll = new BankApi.Reply(null, null, null);
        Long id = connectSophtron();
        sync.advance(owner, id, poll);
        BankApi.Account remote = connection().accounts().getFirst();
        assertThat(remote.currency()).isEqualTo("XXX");
        confirm(id, remote, "EUR");
        assertThat(connection().polling()).isTrue();
        sync.advance(owner, id, poll);
        BankApi.Account linked = connection().accounts().getFirst();
        assertThat(linked.currency()).isEqualTo("EUR");
        assertThat(linked.currencyConfirmedManually()).isTrue();
        assertThat(sync.list(owner).reviews()).extracting(BankApi.Review::count).containsExactly(1);
        sync.syncAccount(owner, id, remote.key());
        sync.advance(owner, id, poll);
        assertThat(connection().accounts().getFirst().sync().problem())
                .isEqualTo("CURRENCY_CONFLICT");
        verify(http)
                .json(
                        eq("POST"),
                        argThat(uri -> uri.getPath().contains("/Transaction/")),
                        anyString(),
                        any());
    }

    @Test
    void sophtronKeepsAccountSelectionAcrossPollingAndVerification() throws Exception {
        JsonNode bank =
                json.readTree("[{\"InstitutionID\":\"123\",\"InstitutionName\":\"Test Bank\"}]");
        JsonNode start = json.readTree("{\"UserInstitutionID\":\"login-id\",\"JobID\":\"job-id\"}");
        JsonNode done = json.readTree("{\"SuccessFlag\":true}");
        JsonNode rows =
                json.readTree(
                        """
            [{"AccountID":"one","AccountName":"Daily","Currency":"EUR","Balance":0},
             {"AccountID":"two","AccountName":"Reserve","Currency":"EUR","Balance":0}]
            """);
        when(http.json(eq("POST"), any(URI.class), anyString(), any()))
                .thenReturn(
                        bank,
                        start,
                        done,
                        rows,
                        start,
                        done,
                        start,
                        done,
                        rows,
                        json.createArrayNode(),
                        json.createArrayNode());
        BankApi.Reply poll = new BankApi.Reply(null, null, null);
        Long id = connectSophtron();
        sync.advance(owner, id, poll);
        linkPair(id, false);
        sync.advance(owner, id, poll);
        assertThat(connection().polling()).isTrue();
        sync.advance(owner, id, poll);
        assertThat(connection().polling()).isFalse();
        for (String account : List.of("one", "two")) {
            verify(http)
                    .json(
                            eq("POST"),
                            eq(
                                    URI.create(
                                            "https://api.sophtron.com/api/UserInstitutionAccount/RefreshUserInstitutionAccount")),
                            anyString(),
                            eq(Map.of("AccountID", account)));
        }
        BankApi.Connection before = connection();
        BankApi.Account selected = before.accounts().get(1);
        ((ObjectNode) rows.get(0)).put("Balance", 888);
        ((ObjectNode) rows.get(1)).put("Balance", 25);
        JsonNode entries =
                json.readTree(
                        """
            [{"TransactionID":"id","TransactionDate":"%s","Amount":"25","Merchant":"Test"}]
            """
                                .formatted(day));
        org.mockito.Mockito.clearInvocations(http);
        when(http.json(eq("POST"), any(URI.class), anyString(), any()))
                .thenReturn(
                        start,
                        json.readTree("{\"TokenSentFlag\":true}"),
                        json.nullNode(),
                        done,
                        rows,
                        entries);
        sync.syncAccount(owner, id, selected.key());
        assertThat(connection().syncingAccountKey()).isEqualTo(selected.key());
        assertThatThrownBy(() -> sync.sync(owner, id, false)).hasMessage("BUSY");
        sync.advance(owner, id, poll);
        assertThat(connection().challenge()).isNotNull();
        assertThatThrownBy(() -> sync.syncAccount(owner, id, before.accounts().getFirst().key()))
                .hasMessage("BUSY");
        sync.advance(owner, id, new BankApi.Reply(null, null, List.of("123456")));
        assertThat(connection().syncingAccountKey()).isEqualTo(selected.key());
        sync.advance(owner, id, poll);
        assertThat(connection().syncingAccountKey()).isNull();
        assertThat(connection().lastSync()).isEqualTo(before.lastSync());
        assertThat(connection().accounts().getFirst()).isEqualTo(before.accounts().getFirst());
        assertThat(connection().accounts().get(1).sync().count()).isOne();
        assertThat(sync.list(owner).reviews())
                .extracting(BankApi.Review::accountId)
                .containsExactly(selected.accountId());
        verify(http)
                .json(
                        eq("POST"),
                        eq(
                                URI.create(
                                        "https://api.sophtron.com/api/UserInstitutionAccount/RefreshUserInstitutionAccount")),
                        anyString(),
                        eq(Map.of("AccountID", "two")));
    }

    @Test
    void backgroundPollingStopsForVerificationAndResumesWithTheOwnersKey() throws Exception {
        when(http.json(eq("POST"), any(URI.class), anyString(), any()))
                .thenReturn(
                        json.readTree(
                                "[{\"InstitutionID\":\"123\",\"InstitutionName\":\"Test Bank\"}]"),
                        json.readTree("{\"UserInstitutionID\":\"login-id\",\"JobID\":\"job-id\"}"),
                        json.readTree("{\"TokenSentFlag\":true}"),
                        json.nullNode(),
                        json.readTree("{\"SuccessFlag\":true}"),
                        json.readTree(
                                "[{\"AccountID\":\"savings\",\"AccountType\":\"Savings\",\"AccountName\":\"Emergency fund\",\"BalanceCurrency\":\"EUR\"}]"));
        Long id = connectSophtron();
        assertThat(connection().polling()).isTrue();
        await().pollInSameThread()
                .atMost(Duration.ofSeconds(18))
                .until(() -> connection().challenge() != null);
        assertThat(connection().challenge().kind()).isEqualTo(BankApi.ChallengeKind.CODE);
        assertThat(connection().polling()).isFalse();
        assertThatThrownBy(
                        () -> sync.advance(owner, id, new BankApi.Reply(null, null, List.of(""))))
                .isInstanceOf(BankSyncException.class);
        sync.advance(owner, id, new BankApi.Reply(null, null, List.of("012345")));
        assertThat(connection().polling()).isTrue();
        await().pollInSameThread()
                .atMost(Duration.ofSeconds(18))
                .until(() -> !connection().accounts().isEmpty());
        assertThat(connection().polling()).isFalse();
        assertThat(connection().challenge()).isNull();
        assertThat(connection().accounts().getFirst().type()).isEqualTo(AccountType.SAVINGS);
        assertThat(connection().accounts().getFirst().institution().name()).isEqualTo("Test Bank");
        assertThat(connections.findById(id).orElseThrow().getPayload())
                .doesNotContain("test-login", "test-password", "012345");
    }

    @Test
    void schedulerOnlyRunsWithOptInAndKeyAndClearsContext() {
        Long id = connect();
        map(id, null);
        sync.schedule(owner, id, new BankApi.Schedule(true, false));
        BankConnection connection = connections.findById(id).orElseThrow();
        connection.setLastAttempt(LocalDateTime.now(ZoneOffset.UTC).minusDays(2));
        connections.save(connection);
        cache.evict(owner);
        EncryptionContext.clear();
        scheduler.daily();
        assertThat(EncryptionContext.getKey()).isNull();
        assertThat(connections.findDue(LocalDateTime.now(ZoneOffset.UTC).minusDays(1))).hasSize(1);
        cache.cacheKey(owner, key);
        scheduler.daily();
        assertThat(EncryptionContext.getKey()).isNull();
        EncryptionContext.setKey(key);
        assertThat(connection().lastCount()).isZero();
        assertThat(connections.findDue(LocalDateTime.now(ZoneOffset.UTC).minusDays(1))).isEmpty();
        sync.schedule(owner, id, new BankApi.Schedule(true, true));
        assertThatThrownBy(() -> sync.sync(owner, id, false)).isInstanceOf(BankSyncException.class);
    }

    @Test
    void aClaimedTokenSurvivesAReadFailureAndResumesWithoutLosingRows() throws Exception {
        when(http.json(eq("GET"), any(URI.class), anyString(), isNull()))
                .thenThrow(new BankSyncException(BankSyncException.Code.RATE_LIMIT))
                .thenReturn(snapshot());
        Long id = connect();
        assertThat(connection().problem()).isEqualTo("RATE_LIMIT");
        sync.sync(owner, id, false);
        assertThat(connection().problem()).isNull();
        map(id, null);
        assertThat(sync.list(owner).reviews()).hasSize(1);
        org.mockito.Mockito.verify(http).claim(any());
    }

    @Test
    void apiNeverReturnsCredentialsAndRequiresAuthentication() throws Exception {
        mvc.perform(get(API)).andExpect(status().isUnauthorized());
        String token = "Bearer " + login.getToken();
        String result =
                mvc.perform(
                                post(API)
                                        .header("Authorization", token)
                                        .header("X-Encryption-Session", login.getEncryptionKey())
                                        .contentType(MediaType.APPLICATION_JSON)
                                        .content(
                                                json.writeValueAsBytes(
                                                        Map.of(
                                                                "provider",
                                                                "SIMPLEFIN",
                                                                "secret",
                                                                TOKEN))))
                        .andExpect(status().isCreated())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(result).doesNotContain("permanent-secret", TOKEN);
        String list =
                mvc.perform(
                                get(API).header("Authorization", token)
                                        .header("X-Encryption-Session", login.getEncryptionKey()))
                        .andExpect(status().isOk())
                        .andReturn()
                        .getResponse()
                        .getContentAsString();
        assertThat(list)
                .contains("Everyday")
                .doesNotContain("permanent-secret", TOKEN, "payload", "acct");
    }
}
