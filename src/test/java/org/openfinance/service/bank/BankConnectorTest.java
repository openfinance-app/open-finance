package org.openfinance.service.bank;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import io.jsonwebtoken.Jwts;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.stream.Stream;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.Arguments;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.MethodSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.ArgumentCaptor;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.BankApi.ChallengeKind;
import org.openfinance.dto.BankApi.Reply;
import org.openfinance.dto.BankApi.Selection;
import org.openfinance.dto.BankApi.Setup;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.exception.BankSyncException;
import org.openfinance.service.bank.BankConnector.Entry;
import org.openfinance.service.bank.BankConnector.Snapshot;
import org.openfinance.service.bank.BankState.Remote;

@ExtendWith(MockitoExtension.class)
class BankConnectorTest {
    @Mock private BankHttp http;
    private final ObjectMapper json = new ObjectMapper().findAndRegisterModules();
    private final BankState state = new BankState();
    private final LocalDate today = LocalDate.of(2026, 1, 16);
    private final Reply empty = new Reply(null, null, null);

    @Test
    void nonEncryptedLedgerStillRequiresAnIndependentBankKey() {
        org.openfinance.config.EncryptionProperties config =
                new org.openfinance.config.EncryptionProperties();
        config.setEnabled(false);
        org.openfinance.security.EncryptionService crypto =
                new org.openfinance.security.EncryptionService("AES/GCM/NoPadding", 12, 128);
        BankVault unconfigured = new BankVault(json, crypto, config, "");
        assertThatThrownBy(unconfigured::requireKey).isInstanceOf(BankSyncException.class);
        BankVault vault = new BankVault(json, crypto, config, "12".repeat(32));
        org.openfinance.entity.BankConnection connection =
                new org.openfinance.entity.BankConnection();
        connection.setUserId(7L);
        connection.setProvider(Provider.SIMPLEFIN);
        state.secret = "permanent-secret";
        vault.seal(connection, state);
        assertThat(connection.getPayload()).doesNotContain("permanent-secret");
        assertThat(vault.open(connection).secret).isEqualTo("permanent-secret");
        connection.setUserId(8L);
        assertThatThrownBy(() -> vault.open(connection)).isInstanceOf(BankSyncException.class);
    }

    @Test
    void legacySnapshotsIgnoreOldCountsAndMappingsDoNotRequireAnInstitution() throws Exception {
        BankState legacy =
                json.readValue(
                        """
            {"provider":"SIMPLEFIN","name":"BankSync","lastCounts":{"k":2},"accounts":[
              {"key":"k","id":"a","name":"Checking","type":"CHECKING","currency":"USD",
               "availableOnly":false}]}
            """,
                        BankState.class);
        assertThat(json.writeValueAsString(legacy)).doesNotContain("lastCounts");
        assertThat(legacy.account("k").institutionName()).isNull();
        Selection choice =
                json.readValue(
                        """
            {"key":"k","name":"My checking","since":"2026-01-01"}
            """,
                        Selection.class);
        assertThat(choice.institutionId()).isNull();
        assertThat(choice.skipInstitution()).isFalse();
    }

    private Setup token(String claim) {
        return new Setup(
                Provider.SIMPLEFIN,
                null,
                Base64.getEncoder().encodeToString(claim.getBytes(StandardCharsets.UTF_8)),
                null,
                null,
                null,
                null,
                null,
                null,
                null);
    }

    @Test
    void simpleFinRejectsArbitraryDestinationsBeforeRequestingThem() {
        SimpleFinConnector connector = new SimpleFinConnector(http);
        for (String url :
                List.of(
                        "http://api.banksync.io/simplefin/claim/a",
                        "https://127.0.0.1/x",
                        "https://api.banksync.io.example.org/x",
                        "https://api.banksync.io@other.invalid/x",
                        "https://api.banksync.io:1234/x")) {
            assertThatThrownBy(() -> connector.begin(state, token(url)))
                    .isInstanceOf(BankSyncException.class);
        }
        verify(http, never()).claim(any());
        when(http.claim(any())).thenReturn("https://a:b@other.invalid/path");
        assertThatThrownBy(
                        () ->
                                connector.begin(
                                        state,
                                        token("https://api.banksync.io/simplefin/claim/test")))
                .isInstanceOf(BankSyncException.class);
        verify(http, never()).json(any(), any(), any(), any());
    }

    @Test
    void lunchFlowUsesBasicAuthAndBookedTimeAndSurfacesPartialResults() throws Exception {
        SimpleFinConnector connector = new SimpleFinConnector(http);
        when(http.claim(any())).thenReturn("https://user:pass@api.lunchflow.app/simplefin");
        connector.begin(state, token("https://api.lunchflow.app/simplefin/claim/once"));
        JsonNode response =
                json.readTree(
                        """
            {"errors":["one institution unavailable"],"accounts":[
              {"id":"1","name":"Personal","currency":"EUR","balance":"100.000000001","balance-date":123,"transactions":[
                {"id":"posted","amount":"-0.123456789111222333","posted":%d,"payee":"A","description":"B"},
                {"id":"pending","pending":true,"posted":123,"amount":"-99"},
                {"id":"waiting","posted":0,"amount":"-20"}]},
              {"id":"excluded","name":"Stock","currency":"USD","holdings":[{"symbol":"A"}]},
              {"id":"card","name":"Card","currency":"USD","extra":{"type":"credit_card"}}
            ]}
            """
                                .formatted(today.atStartOfDay().toEpochSecond(ZoneOffset.UTC)));
        when(http.json(eq("GET"), any(), eq("Basic dXNlcjpwYXNz"), isNull())).thenReturn(response);
        connector.read(state, Map.of(), today);
        assertThat(state.accounts).hasSize(1);
        Remote account = state.accounts.getFirst();
        assertThat(account.balance()).isEqualByComparingTo("100.000000001");
        Snapshot snapshot = connector.read(state, Map.of(account.key(), today.minusDays(5)), today);
        assertThat(snapshot.partial()).isTrue();
        assertThat(snapshot.entries().get(account.key()))
                .singleElement()
                .satisfies(
                        entry -> {
                            assertThat(entry.id()).isEqualTo("posted");
                            assertThat(entry.amount())
                                    .isEqualByComparingTo("-0.123456789111222333");
                            assertThat(entry.booked()).isEqualTo(today);
                        });
        verify(http)
                .json(
                        eq("GET"),
                        eq(
                                URI.create(
                                        "https://api.lunchflow.app/simplefin/accounts?balances-only=1")),
                        eq("Basic dXNlcjpwYXNz"),
                        isNull());
    }

    @Test
    void
            optionalTransactionArraysAndCreditUnionCheckingAreSupportedWhileLoansAndInvestmentsStayOut()
                    throws Exception {
        SimpleFinConnector connector = new SimpleFinConnector(http);
        state.secret = "https://user:pass@api.banksync.io/simplefin";
        JsonNode response =
                json.readTree(
                        """
          {"accounts":[
            {"id":"1","name":"Credit Union Checking","currency":"USD","balance":"200"},
            {"id":"2","name":"Brokerage","currency":"USD","extra":{"account_type":"investment"}},
            {"id":"3","name":"Loan","currency":"USD","extra":{"account_type":"loan"}},
            {"id":"4","name":"Card","currency":"USD","extra":{"type":"credit_card"}},
            {"id":"5","name":"IRA","currency":"USD","holdings":[{"shares":"10"}]},
            {"id":"6","name":"Other","currency":"USD","holdings":[{"shares":"10"}]},
            {"id":"7","name":"SimpleFIN Savings","currency":"USD","holdings":[{"shares":"10"}],
             "transactions":[{"id":"income","posted":%d,"amount":"14.20"}]}]}
          """
                                .formatted(
                                        today.minusDays(1)
                                                .atStartOfDay()
                                                .toEpochSecond(ZoneOffset.UTC)));
        when(http.json(eq("GET"), any(), anyString(), isNull())).thenReturn(response);
        String key = BankData.hash("BankSync", "1");
        String savings = BankData.hash("BankSync", "7");
        Snapshot result =
                connector.read(
                        state, Map.of(key, today.minusDays(3), savings, today.minusDays(3)), today);
        assertThat(state.accounts).extracting(Remote::id).containsExactly("1", "7");
        assertThat(result.entries()).containsOnlyKeys(key, savings);
        assertThat(result.entries().get(savings)).hasSize(1);
        assertThat(result.entries().get(key)).isEmpty();
        assertThat(result.partial()).isFalse();
    }

    @Test
    void historyWindowsAreExclusiveAndDoNotLoseBoundaryEntries() throws Exception {
        SimpleFinConnector connector = new SimpleFinConnector(http);
        state.secret = "https://user:pass@api.lunchflow.app/simplefin";
        LocalDate first = today.minusDays(90);
        long start = first.atStartOfDay().toEpochSecond(ZoneOffset.UTC);
        long boundary = today.atStartOfDay().toEpochSecond(ZoneOffset.UTC);
        JsonNode result =
                json.readTree(
                        """
           {"accounts":[{"id":"1","name":"Everyday","currency":"EUR","transactions":[
              {"id":"early","posted":%d,"amount":"-9.05"},
              {"id":"boundary","posted":%d,"amount":"10.03"}]}]}
           """
                                .formatted(start, boundary));
        when(http.json(eq("GET"), any(), anyString(), isNull())).thenReturn(result);
        String key = BankData.hash("Lunch Flow", "1");
        Snapshot snapshot = connector.read(state, Map.of(key, first), today);
        assertThat(snapshot.entries().get(key))
                .extracting(Entry::id)
                .containsExactly("early", "boundary");
        ArgumentCaptor<URI> request = ArgumentCaptor.forClass(URI.class);
        verify(http, org.mockito.Mockito.times(2))
                .json(eq("GET"), request.capture(), anyString(), isNull());
        assertThat(request.getAllValues())
                .extracting(URI::getQuery)
                .containsExactly(
                        "start-date=" + start + "&end-date=" + boundary,
                        "start-date=" + boundary + "&end-date=" + (boundary + 86400));
    }

    @Test
    void simpleFinFiltersEveryHistoryWindowAndPreservesUnselectedAccounts() throws Exception {
        SimpleFinConnector connector = new SimpleFinConnector(http);
        state.secret = "https://user:pass@bridge.simplefin.org/simplefin";
        JsonNode all =
                json.readTree(
                        """
            {"accounts":[{"id":"a&b+1","name":"Everyday","currency":"EUR"},
                         {"id":"other","name":"Savings","currency":"EUR","balance":"17.00"}]}
            """);
        JsonNode one =
                json.readTree(
                        """
            {"accounts":[{"id":"a&b+1","name":"Everyday","currency":"EUR","balance":"12.34"}],
             "errlist":[{"account_id":"other","code":"act.failed"}]}
            """);
        when(http.json(eq("GET"), any(), anyString(), isNull())).thenReturn(all, one);
        connector.read(state, Map.of(), today);
        Remote untouched = state.accounts.getLast();
        String key = state.accounts.getFirst().key();
        state.syncAccountKey = key;
        Snapshot response = connector.read(state, Map.of(key, today.minusDays(91)), today);
        assertThat(response.partial()).isFalse();
        assertThat(response.entries()).containsOnlyKeys(key);
        assertThat(state.accounts).hasSize(2).endsWith(untouched);
        assertThat(state.accounts.getFirst().balance()).isEqualByComparingTo("12.34");
        ArgumentCaptor<URI> request = ArgumentCaptor.forClass(URI.class);
        verify(http, org.mockito.Mockito.times(3))
                .json(eq("GET"), request.capture(), anyString(), isNull());
        assertThat(request.getAllValues().subList(1, 3))
                .extracting(URI::getRawQuery)
                .allSatisfy(query -> assertThat(query).endsWith("&account=a%26b%2B1"));
    }

    @Test
    void enableBankingSignsWorldwidePersonalDiscoveryWithoutSendingTheQuery() throws Exception {
        EnableBankingConnector connector = new EnableBankingConnector(http);
        KeyPair keys = KeyPairGenerator.getInstance("RSA").generateKeyPair();
        state.clientId = "directory-app";
        state.country = "FR";
        state.secret = Base64.getEncoder().encodeToString(keys.getPrivate().getEncoded());
        URI endpoint =
                URI.create("https://api.enablebanking.com/aspsps?psu_type=personal&service=AIS");
        when(http.json(eq("GET"), eq(endpoint), anyString(), isNull()))
                .thenReturn(
                        json.readTree("{\"aspsps\":[{\"name\":\"EU Bank\",\"country\":\"DE\"}]}"));
        assertThat(connector.directory(state, null).get(0).get("country").asText()).isEqualTo("DE");
        ArgumentCaptor<String> auth = ArgumentCaptor.forClass(String.class);
        verify(http).json(eq("GET"), eq(endpoint), auth.capture(), isNull());
        String jwt = auth.getValue().substring("Bearer ".length());
        assertThat(
                        Jwts.parser()
                                .verifyWith(keys.getPublic())
                                .build()
                                .parseSignedClaims(jwt)
                                .getHeader()
                                .getKeyId())
                .isEqualTo("directory-app");
        // JJWT normalizes both audience formats on read. Check the actual signed JSON.
        JsonNode claims = json.readTree(Base64.getUrlDecoder().decode(jwt.split("\\.")[1]));
        assertThat(claims.path("aud").textValue()).isEqualTo("api.enablebanking.com");
        assertThat(state.country).isEqualTo("FR");
    }

    private Setup enableBankingSetup(KeyPair keys) {
        return new Setup(
                Provider.ENABLE_BANKING,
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

    private String startEnableBankingConsent(String url) throws Exception {
        Setup setup = enableBankingSetup(KeyPairGenerator.getInstance("RSA").generateKeyPair());
        when(http.json(eq("GET"), any(), anyString(), isNull()))
                .thenReturn(
                        json.readTree(
                                """
                    {"aspsps":[{"name":"Test Bank","maximum_consent_validity":15552000}]}
                    """));
        when(http.json(eq("POST"), any(), anyString(), any()))
                .thenReturn(json.createObjectNode().put("url", url));
        return new EnableBankingConnector(http).begin(state, setup);
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "tilisy-sandbox.enablebanking.com",
                "tilisy.enablebanking.com",
                "auth.enablebanking.com"
            })
    void enableBankingPreservesSandboxAndProductionConsentLinks(String host) throws Exception {
        String url = "https://" + host + "/ais/start?sessionid=test%2Bsession&lang=fr";
        assertThat(startEnableBankingConsent(url)).isEqualTo(url);
        assertThat(state.pending()).isTrue();
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "http://tilisy-sandbox.enablebanking.com/ais/start",
                "https://tilisy-sandbox.enablebanking.com.example.org/ais/start",
                "https://unknown.enablebanking.com/ais/start",
                "https://auth.enablebanking.com@example.org/ais/start",
                "https://user@tilisy.enablebanking.com/ais/start",
                "https://auth.enablebanking.com:8443/ais/start",
                "https://auth.enablebanking.com/bad path",
                "//auth.enablebanking.com/ais/start",
                ""
            })
    void enableBankingRejectsInvalidConsentLinksBeforeStartingConsent(String url) {
        assertThatThrownBy(() -> startEnableBankingConsent(url))
                .isInstanceOfSatisfying(
                        BankSyncException.class,
                        error ->
                                assertThat(error.getCode())
                                        .isEqualTo(BankSyncException.Code.INVALID_REDIRECT));
        assertThat(state.pending()).isFalse();
    }

    @ParameterizedTest
    @CsvSource({
        "server_error,CONSENT_UNAVAILABLE",
        "temporarily_unavailable,CONSENT_UNAVAILABLE",
        "access_denied,CONSENT_DENIED",
        "private-message,CONSENT_FAILED"
    })
    void enableBankingNeverExchangesAnErrorCallback(String error, String problem) {
        state.authState = "nonce";
        state.started = Instant.now();
        Reply callback = new Reply("ignored", "nonce", null, error);
        assertThatThrownBy(() -> new EnableBankingConnector(http).complete(state, callback))
                .isInstanceOf(BankSyncException.class)
                .hasMessage(problem);
        assertThat(state.pending()).isFalse();
        assertThat(callback.toString()).isEqualTo("Reply[redacted]");
        verify(http, never()).json(any(), any(), any(), any());
    }

    @Test
    void enableBankingBindsConsentSignsJwtAndReadsAllBookedPages() throws Exception {
        EnableBankingConnector connector = new EnableBankingConnector(http);
        KeyPair keys = KeyPairGenerator.getInstance("RSA").generateKeyPair();
        Setup setup = enableBankingSetup(keys);
        when(http.json(eq("GET"), any(), anyString(), isNull()))
                .thenReturn(
                        json.readTree(
                                """
                {"aspsps":[{"name":"Test Bank","maximum_consent_validity":86400}]}
                """),
                        json.readTree(
                                """
                {"balances":[{"balance_type":"CLBD","balance_amount":{"amount":"24.33","currency":"EUR"},
                "reference_date":"2026-01-16"}]}
                """),
                        json.readTree(
                                """
                {"transactions":[{"status":"PDNG"},{"status":"BOOK","entry_reference":"stable","transaction_id":"temporary",
                "transaction_amount":{"amount":"3.23","currency":"EUR"},"credit_debit_indicator":"DBIT",
                "creditor":{"name":"Shop"},"booking_date":"2026-01-12","remittance_information":["order","123"]}],
                "continuation_key":"second page"}
                """),
                        json.readTree(
                                """
                {"transactions":[{"status":"BOOK","transaction_id":"temporary2","transaction_amount":{"amount":"2.00","currency":"EUR"},
                "credit_debit_indicator":"CRDT","debtor":{"name":"From"},"booking_date":"2026-01-15"}]}
                """));
        when(http.json(eq("POST"), any(), anyString(), any()))
                .thenReturn(
                        json.readTree("{\"url\":\"https://auth.enablebanking.com/ais/start\"}"),
                        json.readTree(
                                """
                {"session_id":"sess","accounts":[{"uid":"temporary","identification_hash":"persistent",
                "cash_account_type":"CACC","currency":"EUR","name":"Everyday"},
                {"uid":"reserve","identification_hash":"other-id","cash_account_type":"SVGS","currency":"EUR","name":"Reserve"},
                {"uid":"debt","cash_account_type":"LOAN"},
                {"uid":"other","cash_account_type":"OTHR","name":"Mortgage"},
                {"cash_account_type":"CACC","name":"Closed","identification_hash":"blocked","currency":"EUR"}]}
                """));
        assertThat(connector.begin(state, setup)).startsWith("https://auth.enablebanking.com/");
        ArgumentCaptor<String> auth = ArgumentCaptor.forClass(String.class);
        verify(http)
                .json(
                        eq("POST"),
                        eq(URI.create("https://api.enablebanking.com/auth")),
                        auth.capture(),
                        any());
        assertThat(
                        Jwts.parser()
                                .verifyWith(keys.getPublic())
                                .build()
                                .parseSignedClaims(auth.getValue().substring(7))
                                .getHeader()
                                .getKeyId())
                .isEqualTo("app");
        assertThatThrownBy(() -> connector.complete(state, new Reply("code", "wrong", null)))
                .isInstanceOf(BankSyncException.class);
        Reply reply = new Reply("code", state.authState, null);
        connector.complete(state, reply);
        assertThatThrownBy(() -> connector.complete(state, reply))
                .isInstanceOf(BankSyncException.class);
        assertThat(state.accounts).hasSize(2);
        Remote reserve = state.accounts.getLast();
        String account = state.accounts.getFirst().key();
        state.syncAccountKey = account;
        List<Entry> entries =
                connector
                        .read(state, Map.of(account, today.minusDays(7)), today)
                        .entries()
                        .get(account);
        assertThat(entries).hasSize(2).extracting(Entry::id).containsExactly("stable", null);
        assertThat(entries.getFirst().amount()).isEqualByComparingTo("-3.23");
        assertThat(entries.getFirst().payee()).isEqualTo("Shop");
        assertThat(entries.getFirst().description()).isEqualTo("order 123");
        assertThat(entries.getLast().payee()).isEqualTo("From");
        assertThat(state.accounts.getFirst().balance()).isEqualByComparingTo("24.33");
        assertThat(state.accounts.getFirst().balanceAt()).isNull();
        assertThat(state.accounts.getFirst().balanceDate()).isEqualTo(today);
        assertThat(state.accounts.getFirst().reportedAt()).isEqualTo("2026-01-16");
        assertThat(state.accounts.getFirst().institutionName()).isEqualTo("Test Bank");
        assertThat(state.accounts.getLast()).isEqualTo(reserve);
        verify(http, never())
                .json(
                        eq("GET"),
                        org.mockito.ArgumentMatchers.<URI>argThat(
                                uri -> uri.getPath().startsWith("/accounts/reserve/")),
                        anyString(),
                        isNull());
        state.validUntil = Instant.EPOCH;
        assertThatThrownBy(() -> connector.read(state, Map.of(account, today), today))
                .isInstanceOf(BankSyncException.class);
    }

    @Test
    void sophtronSupportsSuccessiveChallengesAndSignsTheEndpointName() throws Exception {
        SophtronConnector connector = new SophtronConnector(http, json);
        String secret =
                Base64.getEncoder().encodeToString("test-key".getBytes(StandardCharsets.UTF_8));
        Setup setup =
                new Setup(
                        Provider.SOPHTRON,
                        "user",
                        secret,
                        null,
                        "Test",
                        "inst",
                        null,
                        "bank-login",
                        "bank-password",
                        null);
        when(http.json(eq("POST"), any(), anyString(), any()))
                .thenReturn(
                        json.readTree(
                                "[{\"InstitutionID\":\"inst\",\"InstitutionName\":\"Test Bank\"}]"),
                        json.readTree("{\"UserInstitutionID\":\"link\",\"JobID\":\"job\"}"),
                        json.readTree("{\"TokenMethod\":\"[\\\"SMS\\\",\\\"Phone\\\"]\"}"),
                        json.nullNode(),
                        json.readTree("{\"TokenSentFlag\":true}"),
                        json.nullNode(),
                        json.readTree("{\"SuccessFlag\":true}"),
                        json.readTree(
                                """
                [{"AccountID":"USD","AccountName":"Daily","BalanceCurrency":"USD","AccountType":"Checking",
                  "Balance":100.00,"LastUpdated":"2026-01-16T13:02:21"},
                 {"AccountID":"Plan","AccountType":"Investment"}]
                """),
                        json.readTree(
                                """
                [{"TransactionID":"id","Type":"Debit","TransactionDate":"2026-01-15T00:00:00",
                 "PostDate":"2026-01-16T00:00:00","Merchant":"Grocer","Amount":20.53},{"Pending":true}]
                """));
        connector.begin(state, setup);
        verify(http)
                .json(
                        eq("POST"),
                        eq(
                                URI.create(
                                        "https://api.sophtron.com/api/Institution/GetInstitutionByName")),
                        org.mockito.ArgumentMatchers.startsWith("FIApiAUTH:user:"),
                        any());
        connector.complete(state, empty);
        assertThat(state.challenge.kind()).isEqualTo(ChallengeKind.METHOD);
        connector.complete(state, new Reply(null, null, List.of("SMS")));
        connector.complete(state, empty);
        assertThat(state.challenge.kind()).isEqualTo(ChallengeKind.CODE);
        connector.complete(state, new Reply(null, null, List.of("131313")));
        connector.complete(state, empty);
        assertThat(state.job).isNull();
        assertThat(json.writeValueAsString(state))
                .doesNotContain("131313", "bank-login", "bank-password");
        String account = BankData.hash("USD");
        Snapshot snapshot = connector.read(state, Map.of(account, today.minusDays(4)), today);
        assertThat(state.accounts).hasSize(1);
        assertThat(state.accounts.getFirst().balanceAt())
                .isEqualTo(Instant.parse("2026-01-16T13:02:21Z"));
        assertThat(state.accounts.getFirst().institutionName()).isEqualTo("Test Bank");
        assertThat(snapshot.entries().get(account))
                .singleElement()
                .satisfies(
                        entry -> {
                            assertThat(entry.amount()).isEqualByComparingTo("-20.53");
                            assertThat(entry.booked()).isEqualTo(today);
                        });
    }

    static Stream<Arguments> sophtronChallenges() {
        return Stream.of(
                Arguments.of(
                        Map.of("CaptchaImage", "image"),
                        ChallengeKind.CAPTCHA,
                        List.of("abcd"),
                        "UpdateJobCaptcha",
                        "CaptchaInput",
                        "abcd"),
                Arguments.of(
                        Map.of("SecurityQuestion", "[\"City?\"]"),
                        ChallengeKind.QUESTIONS,
                        List.of("Paris"),
                        "UpdateJobSecurityAnswer",
                        "SecurityAnswer",
                        "[\"Paris\"]"),
                Arguments.of(
                        Map.of("SecurityQuestion", "[\"City?\",\"Color?\"]"),
                        ChallengeKind.QUESTIONS,
                        List.of("Paris", "Blue"),
                        "UpdateJobSecurityAnswer",
                        "SecurityAnswer",
                        "[\"Paris\",\"Blue\"]"),
                Arguments.of(
                        Map.of("TokenRead", "12345", "VerifyPhoneFlag", false),
                        ChallengeKind.PHONE,
                        List.of("true"),
                        "UpdateJobTokenInput",
                        "VerifyPhoneFlag",
                        true));
    }

    @ParameterizedTest
    @MethodSource("sophtronChallenges")
    void sophtronCanAskForVerificationAfterACompletedLoginStep(
            Map<String, Object> prompt,
            ChallengeKind kind,
            List<String> answers,
            String endpoint,
            String field,
            Object value)
            throws Exception {
        SophtronConnector connector = new SophtronConnector(http, json);
        state.secret = "dGVzdA==";
        state.clientId = "user";
        state.job = "job";
        state.started = Instant.now();
        when(http.json(eq("POST"), any(), anyString(), any()))
                .thenReturn(
                        json.readTree("{\"LastStep\":\"LogInPanel\",\"LastStatus\":\"Completed\"}"),
                        json.valueToTree(prompt),
                        json.nullNode(),
                        json.readTree("{\"SuccessFlag\":true}"));

        assertThat(connector.complete(state, empty)).isFalse();
        assertThat(connector.complete(state, empty)).isTrue();
        assertThat(state.challenge.kind()).isEqualTo(kind);
        assertThat(connector.complete(state, new Reply(null, null, answers))).isTrue();
        verify(http)
                .json(
                        eq("POST"),
                        eq(URI.create("https://api.sophtron.com/api/Job/" + endpoint)),
                        anyString(),
                        eq(Map.of("JobID", "job", field, value)));
        assertThat(state.challenge).isNull();
        assertThat(state.pending()).isTrue();
        assertThat(connector.complete(state, empty)).isTrue();
        assertThat(state.pending()).isFalse();
    }

    @Test
    void sophtronReadsBalancesAndTransactionsWithNormalizedJsonDecimals() throws Exception {
        SophtronConnector connector = new SophtronConnector(http, json);
        state.secret = "dGVzdA==";
        state.clientId = "user";
        state.session = "mock";
        String key = BankData.hash("deposit");
        ObjectReader reader = json.reader().with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS);
        when(http.json(eq("POST"), any(), anyString(), any()))
                .thenReturn(
                        reader.readTree(
                                """
                        [{"AccountID":"deposit","AccountType":"Checking","AccountName":"Primary",
                          "BalanceCurrency":"","Balance":1000.00,"LastUpdated":"2026-01-16T11:00:00.123Z"}]
                        """),
                        reader.readTree(
                                """
                        [{"TransactionID":"one","Type":"Debit","Amount":20.00,"PostDate":"2026-01-16"},
                         {"TransactionID":"two","Type":"Credit","Amount":0.000000000000000001,"PostDate":"2026-01-16"}]
                        """));

        Snapshot result = connector.read(state, Map.of(key, today), today);

        assertThat(state.accounts.getFirst().balance().toPlainString()).isEqualTo("1000");
        assertThat(state.accounts.getFirst().currency()).isEqualTo("USD");
        assertThat(result.entries().get(key).getFirst().amount()).isEqualByComparingTo("-20");
        assertThat(result.entries().get(key).getLast().amount())
                .isEqualByComparingTo("0.000000000000000001");
    }

    @ParameterizedTest
    @ValueSource(strings = {"1E+26", "1.1E-18", "1E-19", "-1E+999999999", "1E+", "NaN", "1,23"})
    void rejectsMalformedAndOutOfRangeBankAmounts(String value) {
        assertThatThrownBy(() -> BankData.money(value))
                .isInstanceOf(BankSyncException.class)
                .hasMessage("INVALID_DATA");
    }

    @Test
    void sophtronKeepsLinkedDemoAccountsAndNeverMergesLookalikeRealAccounts() throws Exception {
        SophtronConnector connector = new SophtronConnector(http, json);
        state.secret = "dGVzdA==";
        state.clientId = "user";
        state.session = "mock";
        state.institutionId = "926623ca-5952-4921-8f77-2023f1cdde8e";
        state.name = "Sophtron Bank NoMFA";
        JsonNode rows =
                json.readTree(
                        """
            [{"AccountID":"copy","AccountType":"Checking","AccountName":"Daily","AccountNumber":"1234"},
             {"AccountID":"linked","AccountType":"Checking","AccountName":"Daily","AccountNumber":"1234"},
             {"AccountID":"s1","AccountType":"Savings","AccountName":"Savings","AccountNumber":"5678"},
             {"AccountID":"s2","AccountType":"Savings","AccountName":"Savings","AccountNumber":"5678"}]
            """);
        when(http.json(eq("POST"), any(), anyString(), any()))
                .thenReturn(rows, json.createArrayNode(), rows);
        String key = BankData.hash("linked");
        Snapshot result = connector.read(state, Map.of(key, today), today);
        assertThat(result.entries()).containsOnlyKeys(key);
        assertThat(state.accounts).extracting(Remote::id).containsExactly("linked", "s1");

        state.institutionId = "different-institution";
        connector.read(state, Map.of(), today);
        assertThat(state.accounts)
                .extracting(Remote::id)
                .containsExactly("copy", "linked", "s1", "s2");
    }

    @Test
    void sophtronStopsPollingWhenTheProviderReportsFailure() throws Exception {
        SophtronConnector connector = new SophtronConnector(http, json);
        state.secret = "dGVzdA==";
        state.clientId = "user";
        state.job = "job";
        state.started = Instant.now();
        when(http.json(eq("POST"), any(), anyString(), any()))
                .thenReturn(
                        json.readTree("{\"SuccessFlag\":null}"),
                        json.readTree("{\"SuccessFlag\":false}"));
        connector.complete(state, empty);
        assertThat(state.job).isEqualTo("job");
        assertThatThrownBy(() -> connector.complete(state, empty))
                .isInstanceOfSatisfying(
                        BankSyncException.class,
                        ex ->
                                assertThat(ex.getCode())
                                        .isEqualTo(BankSyncException.Code.AUTHORIZATION));
    }
}
