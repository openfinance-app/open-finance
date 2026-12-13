package org.openfinance.service;

import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import javax.crypto.SecretKey;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.config.EncryptionProperties;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.repository.ImportSessionRepository;
import org.openfinance.repository.UserSettingsRepository;
import org.openfinance.security.EncryptionContext;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.scheduling.annotation.Async;
import org.springframework.stereotype.Component;

/**
 * Runs the (potentially long-running) import confirmation on a background thread.
 *
 * <p>This lives in a dedicated Spring bean so that the {@link Async} proxy boundary is actually
 * crossed when {@link ImportService} triggers it. Calling an {@code @Async} method from within the
 * same bean (self-invocation) bypasses the proxy and executes synchronously, which is precisely the
 * behaviour we want to avoid here — the confirmation of large imports can take well over a minute
 * and must not hold the HTTP worker thread.
 */
@Component
@RequiredArgsConstructor
@Slf4j
public class ImportConfirmationExecutor {

    private final ImportService importService;
    private final EncryptionProperties encryptionProperties;
    private final org.openfinance.security.UserEncryptionLock userEncryptionLock;
    private final MasterPasswordService masterPasswordService;
    private final org.openfinance.repository.UserRepository userRepository;
    private final ImportSessionRepository sessions;
    private final UserSettingsRepository settings;
    private final Executor taskExecutor;

    /** Dispatch only drafts reserved by the committed bank snapshot. */
    public void startBankSyncImports(Long userId, List<Long> sessionIds) {
        SecretKey key = EncryptionContext.getKey();
        try {
            taskExecutor.execute(() -> postBankImports(userId, sessionIds, key));
        } catch (RejectedExecutionException e) {
            log.warn("Bank posting queue is full, leaving the drafts available for review");
            sessionIds.forEach(id -> releaseBankImport(id, userId));
        }
    }

    private void releaseBankImport(Long sessionId, Long userId) {
        try {
            sessions.releaseBankImport(sessionId, userId);
        } catch (RuntimeException e) {
            // The scheduler also recovers expired reservations. Continue with the next account.
            log.warn(
                    "Could not release bank session {} ({})",
                    sessionId,
                    e.getClass().getSimpleName());
        }
    }

    /** Process the accounts in one snapshot sequentially, with one atomic import per account. */
    private void postBankImports(Long userId, List<Long> sessionIds, SecretKey encryptionKey) {
        for (Long sessionId : sessionIds) {
            try (org.openfinance.security.UserEncryptionLock.Scope ignored =
                    userEncryptionLock.acquire(userId, false)) {
                unlock(userId, encryptionKey);
                LocaleContextHolder.setLocale(
                        settings.findByUserId(userId)
                                .map(setting -> setting.getLanguage())
                                .map(Locale::forLanguageTag)
                                .orElse(Locale.ENGLISH));
                List<ImportedTransaction> rows = importService.prepareBankImport(sessionId, userId);
                importService.confirmBankImport(sessionId, userId, rows);
            } catch (Exception ex) {
                log.warn(
                        "Leaving bank session {} for manual review ({})",
                        sessionId,
                        ex.getClass().getSimpleName());
                releaseBankImport(sessionId, userId);
            } finally {
                LocaleContextHolder.resetLocaleContext();
                EncryptionContext.clear();
            }
        }
    }

    private void unlock(Long userId, SecretKey encryptionKey) {
        if (encryptionProperties.isEnabled() && encryptionKey == null) {
            throw new IllegalStateException("An encryption key is required to confirm this import");
        }
        if (encryptionProperties.isEnabled()) {
            masterPasswordService.verify(
                    userRepository.findById(userId).orElseThrow(), encryptionKey);
        }
        EncryptionContext.setKey(encryptionKey);
    }

    /**
     * Execute the import confirmation asynchronously. On success the session is left in {@code
     * COMPLETED} status; on failure it is marked {@code FAILED} so the polling client can surface
     * an error.
     *
     * @param sessionId the import session ID
     * @param userId the owning user ID
     * @param accountId the target account ID (may be null for auto-creation)
     * @param categoryMappings imported-category-name to category-ID mappings
     * @param skipDuplicates whether to skip transactions flagged as duplicates
     */
    @Async("taskExecutor")
    public void runAsync(
            Long sessionId,
            Long userId,
            Long accountId,
            Map<String, Long> categoryMappings,
            boolean skipDuplicates,
            SecretKey encryptionKey) {
        try (org.openfinance.security.UserEncryptionLock.Scope ignored =
                userEncryptionLock.acquire(userId, false)) {
            unlock(userId, encryptionKey);
            importService.confirmImport(
                    sessionId, userId, accountId, categoryMappings, skipDuplicates);
        } catch (Exception ex) {
            log.error(
                    "Async import confirmation failed for session {}: {}",
                    sessionId,
                    ex.getMessage(),
                    ex);
            importService.markImportFailed(sessionId, ex.getMessage());
        } finally {
            EncryptionContext.clear();
        }
    }
}
