package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.doAnswer;

import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.openfinance.security.PasswordService;
import org.springframework.boot.test.mock.mockito.SpyBean;

class RegistrationWriteBoundaryIntegrationTest extends AuditApiTestSupport {
    @SpyBean private PasswordService passwordService;

    @Test
    void registrationSurvivesAnUnrelatedCommitAfterCheckingUniqueness() throws Exception {
        // Simulate a background writer after registration has read the users table. A transaction
        // spanning both the lookup and insert would now try to upgrade a stale SQLite snapshot.
        AtomicInteger writes = new AtomicInteger();
        doAnswer(
                        call -> {
                            writes.set(
                                    CompletableFuture.supplyAsync(
                                                    () ->
                                                            jdbc.update(
                                                                    "UPDATE users SET email = ? WHERE id = ?",
                                                                    "changed"
                                                                            + owner.id()
                                                                            + "@example.invalid",
                                                                    owner.id()))
                                            .get(10, TimeUnit.SECONDS));
                            return call.callRealMethod();
                        })
                .when(passwordService)
                .hashPassword(anyString());

        Auth other = register();

        assertThat(writes.get()).isOne();
        assertThat(other.id()).isNotEqualTo(owner.id());
    }
}
