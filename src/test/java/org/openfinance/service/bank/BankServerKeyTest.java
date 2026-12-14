package org.openfinance.service.bank;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.isNull;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.time.Clock;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.openfinance.config.TestDatabaseConfig;
import org.openfinance.dto.BankApi;
import org.openfinance.dto.UserRegistrationRequest;
import org.openfinance.entity.BankConnection.Provider;
import org.openfinance.entity.Currency;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.security.EncryptionContext;
import org.openfinance.service.ImportService;
import org.openfinance.service.UserReportingClock;
import org.openfinance.service.UserService;
import org.openfinance.util.DatabaseCleanupService;
import org.openfinance.util.ReportingClock;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.ActiveProfiles;

@SpringBootTest(
        properties = {
            "application.encryption.enabled=false",
            "application.scheduled.crypto-list.mode=DEFAULT",
            "BANK_SYNC_KEY=000102030405060708090a0b0c0d0e0f101112131415161718191a1b1c1d1e1f"
        })
@Import(TestDatabaseConfig.class)
@ActiveProfiles("test")
class BankServerKeyTest {
    @Autowired private DatabaseCleanupService cleanup;
    @Autowired private CurrencyRepository currencies;
    @Autowired private UserService users;
    @Autowired private BankSyncService sync;
    @Autowired private BankSyncScheduler scheduler;
    @Autowired private ImportService imports;
    @Autowired private TransactionRepository transactions;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private ObjectMapper json;
    @MockBean private BankHttp http;
    @MockBean private UserReportingClock calendars;

    @Test
    void plaintextLedgerKeepsCredentialsSealedAndChecksDailyWithoutAUserSession() throws Exception {
        cleanup.execute();
        currencies.save(Currency.builder().code("EUR").name("Euro").symbol("€").build());
        Long owner =
                users.registerUser(
                                UserRegistrationRequest.builder()
                                        .username("bankuser")
                                        .email("bankuser@example.com")
                                        .password("Password123!")
                                        .skipSeeding(true)
                                        .build())
                        .getId();
        users.updateBaseCurrency(owner, "EUR");
        assertThat(EncryptionContext.getKey()).isNull();
        String token =
                Base64.getEncoder()
                        .encodeToString(
                                "https://api.banksync.io/simplefin/claim/testing"
                                        .getBytes(StandardCharsets.UTF_8));
        when(http.claim(any())).thenReturn("https://test:secret@api.banksync.io/simplefin");
        LocalDate today = LocalDate.now(ZoneOffset.UTC);
        String account =
                """
            {"accounts":[{"id":"remote","name":"Everyday","currency":"EUR","balance":"2.55",
            "transactions":[%s]}]}
            """;
        String purchase =
                """
            {"id":"posted","posted":%d,"amount":"-1.11","payee":"Market"}
            """
                        .formatted(today.minusDays(1).atStartOfDay().toEpochSecond(ZoneOffset.UTC));
        var empty = json.readTree(account.formatted(""));
        when(http.json(eq("GET"), any(), anyString(), isNull()))
                .thenReturn(empty, empty, json.readTree(account.formatted(purchase)));
        Long id =
                sync.connect(
                                owner,
                                null,
                                new BankApi.Setup(
                                        Provider.SIMPLEFIN,
                                        null,
                                        token,
                                        null,
                                        null,
                                        null,
                                        null,
                                        null,
                                        null,
                                        null))
                        .id();
        String key = sync.list(owner).connections().getFirst().accounts().getFirst().key();
        sync.select(
                owner,
                id,
                new BankApi.Mapping(
                        List.of(
                                new BankApi.Selection(
                                        key, null, "Wallet", null, today.minusDays(7)))));
        sync.schedule(owner, id, new BankApi.Schedule(true, false));
        BankApi.Review opening = sync.list(owner).reviews().getFirst();
        assertThat(opening.count()).isZero();
        assertThat(imports.reviewTransactions(opening.id(), owner)).isEmpty();
        assertThat(sync.list(owner).connections().getFirst().accounts().getFirst().ledgerBalance())
                .isZero();
        imports.confirmImport(opening.id(), owner, opening.accountId(), Map.of(), true);
        assertThat(sync.list(owner).connections().getFirst().accounts().getFirst().ledgerBalance())
                .isEqualByComparingTo("2.55");
        assertThat(transactions.findByAccountId(opening.accountId())).isEmpty();
        assertThat(sync.list(owner).reviews()).isEmpty();
        assertThat(
                        jdbc.queryForObject(
                                "SELECT payload FROM bank_connections WHERE id=?",
                                String.class,
                                id))
                .isNotBlank()
                .doesNotContain("secret", "Everyday", "banksync.io", token);
        jdbc.update("UPDATE bank_connections SET last_attempt=NULL WHERE id=?", id);
        Clock tokyo =
                Clock.fixed(today.atTime(22, 0).toInstant(ZoneOffset.UTC), ZoneId.of("Asia/Tokyo"));
        when(calendars.forUser(owner)).thenReturn(tokyo);
        Clock previous = ReportingClock.current();
        scheduler.daily();
        assertThat(ReportingClock.current()).isSameAs(previous);
        assertThat(EncryptionContext.getKey()).isNull();
        BankApi.Review review = sync.list(owner).reviews().getFirst();
        assertThat(review.name()).endsWith(today.plusDays(1).toString());
        assertThat(transactions.findByAccountId(review.accountId())).isEmpty();

        // Losing the key must still allow removal and approval of the ordinary saved review.
        jdbc.update("UPDATE bank_connections SET payload=? WHERE id=?", "unreadable", id);
        BankApi.Connection locked = sync.list(owner).connections().getFirst();
        assertThat(locked.problem()).isEqualTo("LOCKED");
        assertThat(locked.accounts())
                .singleElement()
                .satisfies(
                        linked -> {
                            assertThat(linked.accountId()).isEqualTo(opening.accountId());
                            assertThat(linked.name()).isEqualTo("Wallet");
                            assertThat(linked.unavailable()).isTrue();
                            assertThat(linked.balance()).isNull();
                            assertThat(linked.sync()).isNull();
                        });
        sync.disconnect(owner, id);
        assertThat(sync.list(owner).connections()).isEmpty();
        imports.confirmImport(review.id(), owner, review.accountId(), Map.of(), true);
        assertThat(transactions.findByAccountId(review.accountId()))
                .singleElement()
                .satisfies(row -> assertThat(row.isBankSynced()).isTrue());
    }
}
