package org.openfinance.service.bank;

import java.time.Instant;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.atomic.AtomicBoolean;
import javax.crypto.SecretKey;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.config.EncryptionProperties;
import org.openfinance.dto.BankApi.Reply;
import org.openfinance.entity.ImportSession.ImportStatus;
import org.openfinance.exception.BankSyncException;
import org.openfinance.exception.ResourceNotFoundException;
import org.openfinance.repository.BankConnectionRepository;
import org.openfinance.repository.ImportSessionRepository;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionKeyCache;
import org.openfinance.security.UserEncryptionLock;
import org.openfinance.service.UserReportingClock;
import org.openfinance.service.bank.BankSyncServiceImpl.Poll;
import org.openfinance.util.ReportingClock;
import org.springframework.boot.autoconfigure.condition.ConditionalOnProperty;
import org.springframework.context.event.EventListener;
import org.springframework.scheduling.TaskScheduler;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

@Component
@ConditionalOnProperty(
        name = "application.live-demo.enabled",
        havingValue = "false",
        matchIfMissing = true)
@Slf4j
@RequiredArgsConstructor
class BankSyncScheduler {
    private final BankConnectionRepository connections;
    private final ImportSessionRepository sessions;
    private final BankSyncService service;
    private final EncryptionKeyCache cache;
    private final UserEncryptionLock lock;
    private final EncryptionProperties encryption;
    private final TaskScheduler scheduler;
    private final Executor taskExecutor;
    private final UserReportingClock calendars;
    private final AtomicBoolean checking = new AtomicBoolean();
    private final Set<Long> queued = ConcurrentHashMap.newKeySet();

    @Scheduled(initialDelay = 60000, fixedDelay = 900000)
    public void tick() {
        // Keep slow provider requests off the single scheduler thread shared by the application.
        if (!checking.compareAndSet(false, true)) return;
        try {
            taskExecutor.execute(
                    () -> {
                        try {
                            daily();
                        } finally {
                            checking.set(false);
                        }
                    });
        } catch (RejectedExecutionException e) {
            checking.set(false);
            log.warn("Bank sync deferred until the next check");
        }
    }

    void daily() {
        LocalDateTime now = LocalDateTime.now(ZoneOffset.UTC);
        // Even a zero-row UPDATE acquires SQLite's write lock. Keep idle checks read-only.
        if (sessions.existsByStatusAndBankPostingUntilLessThanEqual(ImportStatus.IMPORTING, now)) {
            sessions.releaseExpiredBankImports(now);
        }
        for (BankConnectionRepository.Due due : connections.findDue(now.minusDays(1))) {
            run(due.getUserId(), () -> service.sync(due.getUserId(), due.getId(), true));
        }
    }

    /**
     * Persist the job before queuing the next step. A challenge suspends polling until answered.
     */
    @EventListener
    public void queue(Poll poll) {
        if (!queued.add(poll.id())) return;
        scheduler.schedule(() -> dispatch(poll), Instant.now().plusSeconds(5));
    }

    private void dispatch(Poll poll) {
        try {
            taskExecutor.execute(
                    () -> {
                        queued.remove(poll.id());
                        run(
                                poll.owner(),
                                () ->
                                        service.advance(
                                                poll.owner(),
                                                poll.id(),
                                                new Reply(null, null, null)));
                    });
        } catch (RejectedExecutionException e) {
            queued.remove(poll.id());
            queue(poll);
        }
    }

    private void run(Long owner, Runnable work) {
        try (UserEncryptionLock.Scope ignored = lock.acquire(owner, false)) {
            EncryptionContext.clear();
            if (encryption.isEnabled()) {
                SecretKey key = cache.getKey(owner).orElse(null);
                if (key == null) return;
                EncryptionContext.setKey(key);
            }
            // Daily reads and provider polls run without the request's reporting calendar.
            try (ReportingClock.Scope calendar = ReportingClock.use(calendars.forUser(owner))) {
                work.run();
            }
        } catch (ResourceNotFoundException | BankSyncException ignored) {
            // Disconnected, paused, or a provider failure already recorded on this connection.
        } catch (RuntimeException e) {
            log.warn("Bank sync could not complete ({})", e.getClass().getSimpleName());
        } finally {
            EncryptionContext.clear();
        }
    }
}
