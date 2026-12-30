package org.openfinance.service;

import java.math.BigDecimal;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.stream.Collectors;
import javax.crypto.SecretKey;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.config.EncryptionProperties;
import org.openfinance.dto.AccountRequest;
import org.openfinance.dto.AccountResponse;
import org.openfinance.dto.AccountSearchCriteria;
import org.openfinance.dto.AccountSummaryResponse;
import org.openfinance.dto.AmountCurrencyMode;
import org.openfinance.dto.MetadataUpdateRequest;
import org.openfinance.dto.PortfolioTotals;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.Institution;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.AccountHasTransactionsException;
import org.openfinance.exception.AccountNotFoundException;
import org.openfinance.exception.InstitutionNotFoundException;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.mapper.AccountMapper;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AttachmentRepository;
import org.openfinance.repository.InstitutionRepository;
import org.openfinance.repository.InterestRateVariationRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.service.history.ReversibleOperation;
import org.openfinance.service.history.SerializedFinancialWrite;
import org.openfinance.specification.AccountSpecification;
import org.openfinance.util.AmountComparison;
import org.openfinance.util.ReportingClock;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Caching;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service layer for managing financial accounts.
 *
 * <p>This service handles business logic for account CRUD operations, including:
 *
 * <ul>
 *   <li>Creating new accounts with encrypted sensitive fields
 *   <li>Updating existing accounts
 *   <li>Closing accounts and recording soft deletion separately
 *   <li>Retrieving accounts with decrypted data
 * </ul>
 *
 * <p><strong>Security Note:</strong> The {@code name} and {@code description} fields are encrypted
 * before storing in the database and decrypted when reading. The encryption key must be provided by
 * the caller (typically from the user's session after authentication).
 *
 * <p>Requirement REQ-2.2: Account Management - CRUD operations for financial accounts
 *
 * <p>Requirement REQ-2.18: Data encryption at rest for sensitive fields
 *
 * <p>Requirement REQ-3.2: Authorization - Users can only access their own accounts
 *
 * @see org.openfinance.entity.Account
 * @see org.openfinance.dto.AccountRequest
 * @see org.openfinance.dto.AccountResponse
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class AccountService {
    private final org.openfinance.repository.RecurringTransactionRepository
            recurringTransactionRepository;

    private final AccountRepository accountRepository;
    private final org.openfinance.repository.AccountStatusHistoryRepository
            accountStatusHistoryRepository;
    private final org.openfinance.repository.NetWorthRepository netWorthRepository;
    private final AccountMapper accountMapper;
    private final EncryptionService encryptionService;
    private final TransactionRepository transactionRepository;
    private final org.springframework.beans.factory.ObjectProvider<TransactionService>
            transactionService;
    private final InstitutionService institutionService;
    private final InstitutionRepository institutionRepository;
    private final InterestRateVariationRepository interestRateVariationRepository;
    private final UserRepository userRepository;
    private final ExchangeRateService exchangeRateService;
    private final org.openfinance.repository.AssetRepository assetRepository;
    private final OperationHistoryService operationHistoryService;
    private final SearchTokenService searchTokenService;
    private final AttachmentRepository attachmentRepository;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final EncryptionProperties encryptionProperties;
    private final org.openfinance.config.BusinessRulesProperties businessRules;
    private final CurrencyConversionHelper currencyConversionHelper;
    private final AccountCurrencyService accountCurrencyService;
    private final org.springframework.context.MessageSource messageSource;

    /**
     * Creates a new account for the specified user.
     *
     * <p>The account name and description are encrypted before storing in the database. The
     * encryption key must be derived from the user's master password.
     *
     * <p>Requirement REQ-2.2.1: Create new account with encrypted sensitive data
     *
     * @param userId the ID of the user creating the account
     * @param request the account creation request containing account details
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the created account with decrypted data
     * @throws IllegalArgumentException if userId, request, or encryptionKey is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "accountSummaries",
                            "netWorthSummary",
                            "assetAllocation",
                            "portfolioPerformance"
                        },
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation"
                        },
                        allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ACCOUNT,
            operation = OperationType.CREATE,
            userArgument = 0,
            idArgument = -1)
    public AccountResponse createAccount(Long userId, AccountRequest request) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Account request cannot be null");
        }
        if (encryptionProperties.isEnabled()
                && org.openfinance.security.EncryptionContext.getKey() == null) {
            throw new IllegalArgumentException("Encryption key required for account operations");
        }
        log.debug(
                "Creating account for user {}: type={}, currency={}",
                userId,
                request.getType(),
                request.getCurrency());

        // Map request to entity
        Account account = accountMapper.toEntity(request);
        account.setUserId(userId);

        // Default opening date if not provided (Requirement: Opening date is mandatory
        // in DB)
        if (account.getOpeningDate() == null) {
            account.setOpeningDate(ReportingClock.today());
        }

        // Encrypt sensitive fields handled by JPA converter automatically

        // Set institution if provided (REQ-2.6.1.3)
        if (request.getInstitutionId() != null) {
            Institution institution =
                    institutionRepository
                            .findVisibleById(request.getInstitutionId(), userId)
                            .orElseThrow(
                                    () ->
                                            new InstitutionNotFoundException(
                                                    request.getInstitutionId()));
            account.setInstitution(institution);
        }

        // Save to database
        Account savedAccount = accountRepository.save(account);
        invalidateSnapshotsFrom(userId, savedAccount.getOpeningDate());
        indexAccountSearchTokens(savedAccount, request.getName(), request.getDescription());
        log.info(
                "Account created successfully: id={}, userId={}, type={}",
                savedAccount.getId(),
                userId,
                savedAccount.getType());

        // Handle initial interest rate variation if enabled
        if (Boolean.TRUE.equals(request.getIsInterestEnabled())
                && request.getInterestRate() != null) {
            org.openfinance.entity.InterestRateVariation variation =
                    org.openfinance.entity.InterestRateVariation.builder()
                            .accountId(savedAccount.getId())
                            .rate(request.getInterestRate())
                            .taxRate(
                                    request.getTaxRate() != null
                                            ? request.getTaxRate()
                                            : java.math.BigDecimal.ZERO)
                            .validFrom(savedAccount.getOpeningDate())
                            .build();
            interestRateVariationRepository.save(variation);
        }

        // Decrypt and return response
        AccountResponse response = toResponseWithDecryption(savedAccount);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.ACCOUNT,
                savedAccount.getId(),
                request.getName(),
                OperationType.CREATE,
                (Object) null,
                null);

        return response;
    }

    /** Applies only the explicitly supplied metadata; preserves financial state. */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "accountSummaries",
                            "netWorthSummary",
                            "assetAllocation",
                            "portfolioPerformance"
                        },
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation"
                        },
                        allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ACCOUNT,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public AccountResponse updateMetadata(
            Long accountId, Long userId, MetadataUpdateRequest.Account patch) {
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        AccountRequest request =
                AccountRequest.builder()
                        .name(account.getName())
                        .currency(account.getCurrency())
                        .type(patch.getType() == null ? account.getType() : patch.getType())
                        .description(
                                patch.getDescription() == null
                                        ? account.getDescription()
                                        : patch.getDescription())
                        .institutionId(
                                patch.isInstitutionIdPresent()
                                        ? patch.getInstitutionId()
                                        : account.getInstitution() == null
                                                ? null
                                                : account.getInstitution().getId())
                        .adjustBalance(false)
                        .build();
        return updateAccount(accountId, userId, request);
    }

    /**
     * Updates an existing account.
     *
     * <p>Only the account owner can update the account. Sensitive fields are re-encrypted if they
     * have changed.
     *
     * <p>Requirement REQ-2.2.3: Update existing account
     *
     * <p>Requirement REQ-3.2: Authorization check - verify account ownership
     *
     * @param accountId the ID of the account to update
     * @param userId the ID of the user updating the account (for authorization)
     * @param request the account update request
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the updated account with decrypted data
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "accountSummaries",
                            "netWorthSummary",
                            "assetAllocation",
                            "portfolioPerformance"
                        },
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation"
                        },
                        allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ACCOUNT,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public AccountResponse updateAccount(Long accountId, Long userId, AccountRequest request) {
        log.debug("Updating account {}: userId={}", accountId, userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Account request cannot be null");
        }
        // Fetch account and verify ownership (Requirement 3.2: Authorization)
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        account.requireEditableLedger();

        if (request.getOpeningDate() != null
                && transactionRepository.findByUserIdAndAccountId(userId, accountId).stream()
                        .anyMatch(
                                t ->
                                        !Boolean.TRUE.equals(t.getIsDeleted())
                                                && t.getDate()
                                                        .isBefore(request.getOpeningDate()))) {
            throw new org.openfinance.exception.InvalidTransactionException(
                    "The account opening date cannot follow existing transactions");
        }

        if (accountRepository.isLiabilityBalanceSource(accountId, userId)
                && (!account.getCurrency().equalsIgnoreCase(request.getCurrency())
                        || request.getType() != AccountType.CREDIT_CARD)) {
            throw new org.openfinance.exception.InvalidTransactionException(
                    "Remove the linked credit-card liability before changing this account's currency or type");
        }
        // Capture snapshot before update for history
        AccountResponse beforeSnapshot = toResponseWithDecryption(account);

        // Update fields from request (only non-null fields will be copied)
        String previousCurrency = account.getCurrency();
        java.time.LocalDate previousOpeningDate = account.getOpeningDate();
        accountMapper.updateEntityFromRequest(request, account);
        if (!java.util.Objects.equals(previousOpeningDate, account.getOpeningDate())) {
            java.time.LocalDate cutoff =
                    previousOpeningDate == null
                                    || (account.getOpeningDate() != null
                                            && account.getOpeningDate()
                                                    .isBefore(previousOpeningDate))
                            ? account.getOpeningDate()
                            : previousOpeningDate;
            invalidateSnapshotsFrom(userId, cutoff);
        }
        accountCurrencyService.change(account, previousCurrency, userId, ReportingClock.today());
        String balanceCurrency =
                request.getBalanceCurrency() == null
                        ? previousCurrency
                        : request.getBalanceCurrency();
        java.math.BigDecimal desiredBalance = request.getInitialBalance();
        if (!Boolean.FALSE.equals(request.getAdjustBalance())
                && !balanceCurrency.equalsIgnoreCase(account.getCurrency())) {
            desiredBalance =
                    desiredBalance
                            .multiply(
                                    exchangeRateService.getExchangeRate(
                                            balanceCurrency,
                                            account.getCurrency(),
                                            ReportingClock.today()))
                            .setScale(18, java.math.RoundingMode.HALF_UP);
        }
        java.math.BigDecimal adjustment =
                Boolean.FALSE.equals(request.getAdjustBalance())
                        ? java.math.BigDecimal.ZERO
                        : desiredBalance.subtract(account.getBalance());

        // Handle institution update (REQ-2.6.1.3)
        if (request.getInstitutionId() != null) {
            Institution institution =
                    institutionRepository
                            .findVisibleById(request.getInstitutionId(), userId)
                            .orElseThrow(
                                    () ->
                                            new InstitutionNotFoundException(
                                                    request.getInstitutionId()));
            account.setInstitution(institution);
        } else if (request.getInstitutionId() == null) {
            // Allow clearing institution
            account.setInstitution(null);
        }

        // Sensitive fields handled by JPA converter — just set plain text from request
        account.setName(request.getName());

        if (request.getDescription() != null && !request.getDescription().isBlank()) {
            account.setDescription(request.getDescription());
        } else if (request.getDescription() != null) {
            // explicit empty description -> clear stored value
            account.setDescription(null);
        }

        if (request.getAccountNumber() != null && !request.getAccountNumber().isBlank()) {
            account.setAccountNumber(request.getAccountNumber());
        } else if (request.getAccountNumber() != null) {
            // explicit empty account number -> clear stored value
            account.setAccountNumber(null);
        }

        // Save changes
        Account updatedAccount = accountRepository.save(account);
        if (adjustment.signum() != 0) {
            transactionService
                    .getObject()
                    .createTransaction(
                            userId,
                            org.openfinance.dto.TransactionRequest.builder()
                                    .accountId(accountId)
                                    .type(
                                            adjustment.signum() > 0
                                                    ? TransactionType.INCOME
                                                    : TransactionType.EXPENSE)
                                    .amount(adjustment.abs())
                                    .currency(account.getCurrency())
                                    .date(ReportingClock.today())
                                    .description(
                                            messageSource.getMessage(
                                                    "transaction.balance.adjustment",
                                                    null,
                                                    org.springframework.context.i18n
                                                            .LocaleContextHolder.getLocale()))
                                    .build());
        }
        indexAccountSearchTokens(updatedAccount, request.getName(), request.getDescription());
        log.info("Account updated successfully: id={}, userId={}", accountId, userId);

        // Decrypt and return response
        AccountResponse updateResponse = toResponseWithDecryption(updatedAccount);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.ACCOUNT,
                accountId,
                request.getName(),
                OperationType.UPDATE,
                beforeSnapshot,
                null);

        return updateResponse;
    }

    /**
     * Removes an erroneous account from reports back to its opening date. Retain the tombstone for
     * undo and any soft-deleted ledger references. Close keeps its financial history.
     *
     * <p><strong>Business Rule:</strong> Accounts with active transactions cannot be deleted. This
     * prevents orphaned transactions and maintains data integrity. Users must delete or reassign
     * all transactions before deleting the account.
     *
     * <p>Requirement REQ-2.2.4: Soft delete accounts
     *
     * <p>Requirement REQ-3.2: Authorization check - verify account ownership
     *
     * <p>Requirement REQ-2.5: Data integrity - prevent deletion of accounts with active
     * transactions
     *
     * @param accountId the ID of the account to delete
     * @param userId the ID of the user deleting the account (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting the account name (for error
     *     messages)
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws AccountHasTransactionsException if account has active transactions
     * @throws IllegalArgumentException if accountId, userId, or encryptionKey is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "accountSummaries",
                            "netWorthSummary",
                            "assetAllocation",
                            "portfolioPerformance"
                        },
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation"
                        },
                        allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ACCOUNT,
            operation = OperationType.DELETE,
            userArgument = 1,
            idArgument = 0)
    public void deleteAccount(Long accountId, Long userId) {
        log.debug("Deleting account id: {} for user: {}", accountId, userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Fetch account and verify ownership (Requirement 3.2: Authorization)
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        requireDeletable(account);
        // Check for active transactions (Requirement 2.5: Data integrity)
        Long transactionCount = transactionRepository.countByAccountId(accountId);
        if (transactionCount > 0) {
            // Account name already decrypted by JPA converter
            String nameToLog = account.getName();
            log.warn("Cannot delete account {} with {} transactions", accountId, transactionCount);
            throw AccountHasTransactionsException.forAccount(nameToLog, transactionCount);
        }

        // Capture snapshot before delete for history (only if key provided)
        AccountResponse beforeDeleteSnapshot = null;
        String decryptedName = null;
        if (org.openfinance.security.EncryptionContext.getKey() != null) {
            try {
                beforeDeleteSnapshot = toResponseWithDecryption(account);
                decryptedName = beforeDeleteSnapshot.getName();
            } catch (Exception e) {
                log.warn("Failed to capture snapshot for history: {}", e.getMessage());
            }
        }

        account.setIsActive(false);
        account.setDeletedDate(account.getOpeningDate());
        accountRepository.save(account);
        invalidateSnapshotsFrom(userId, account.getOpeningDate());
        searchTokenService.removeEntity("ACCOUNT", accountId);
        attachmentRepository.deleteByUserIdAndEntityTypeAndEntityId(
                userId, EntityType.ACCOUNT, accountId);

        log.info("Account soft-deleted successfully: id={}, userId={}", accountId, userId);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.ACCOUNT,
                accountId,
                decryptedName != null ? decryptedName : "Account " + accountId,
                OperationType.DELETE,
                beforeDeleteSnapshot,
                null);
    }

    /**
     * Closes an account by setting isActive = false.
     *
     * <p>Closing preserves its financial position and historical data, including transactions. The
     * account no longer appears in active views and can be reopened later.
     *
     * <p>Unlike {@link #deleteAccount(Long, Long)}, this method allows closing accounts that have
     * transactions associated with them.
     *
     * <p>Requirement: Close account functionality - Toggle Active/Close state
     *
     * <p>Requirement REQ-3.2: Authorization check - verify account ownership
     *
     * @param accountId the ID of the account to close
     * @param userId the ID of the user closing the account (for authorization)
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if accountId or userId is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "accountSummaries",
                            "netWorthSummary",
                            "assetAllocation",
                            "portfolioPerformance"
                        },
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation"
                        },
                        allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ACCOUNT,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public void closeAccount(Long accountId, Long userId) {
        log.debug("Closing account {}: userId={}", accountId, userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Fetch account and verify ownership
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));

        if (accountRepository.isLiabilityBalanceSource(accountId, userId)) {
            throw new org.openfinance.exception.InvalidTransactionException(
                    "Remove the linked credit-card liability before closing this account; the account retains its balance");
        }
        // Check if already closed
        if (!account.getIsActive()) {
            log.warn("Account {} is already closed", accountId);
            return; // Already closed, no action needed
        }

        // Closing hides the account from active workflows but preserves its net-worth position.
        account.setIsActive(false);
        accountRepository.save(account);
        recordAccountStatus(account, false);
        recurringTransactionRepository
                .findByUserIdAndAccountId(userId, accountId)
                .forEach(
                        template -> {
                            template.setIsActive(false);
                            recurringTransactionRepository.save(template);
                        });

        log.info("Account closed successfully: id={}, userId={}", accountId, userId);
    }

    /**
     * Reopens a closed account by setting isActive = true.
     *
     * <p>Reopening an account makes it active again. All historical data including transactions is
     * preserved and the account will appear in active views.
     *
     * <p>Requirement: Close account functionality - Toggle Active/Close state
     *
     * <p>Requirement REQ-3.2: Authorization check - verify account ownership
     *
     * @param accountId the ID of the account to reopen
     * @param userId the ID of the user reopening the account (for authorization)
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if accountId or userId is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "accountSummaries",
                            "netWorthSummary",
                            "assetAllocation",
                            "portfolioPerformance"
                        },
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation"
                        },
                        allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ACCOUNT,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public void reopenAccount(Long accountId, Long userId) {
        log.debug("Reopening account {}: userId={}", accountId, userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Fetch account and verify ownership
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        account.requireEditableLedger();

        // Check if already active
        if (account.getIsActive()) {
            log.warn("Account {} is already active", accountId);
            return; // Already active, no action needed
        }

        // Reopen account
        account.setIsActive(true);
        accountRepository.save(account);
        recordAccountStatus(account, true);

        log.info("Account reopened successfully: id={}, userId={}", accountId, userId);
    }

    private void recordAccountStatus(Account account, boolean active) {
        java.time.LocalDate today = ReportingClock.today();
        accountStatusHistoryRepository.save(
                org.openfinance.entity.AccountStatusHistory.builder()
                        .accountId(account.getId())
                        .userId(account.getUserId())
                        .effectiveDate(today)
                        .active(active)
                        .build());
    }

    private void requireDeletable(Account account) {
        account.requireEditableLedger();
        if (accountRepository.isLiabilityBalanceSource(account.getId(), account.getUserId())
                || !assetRepository
                        .findByUserIdAndAccountId(account.getUserId(), account.getId())
                        .isEmpty()) {
            throw linkedAccount();
        }
    }

    private InvalidTransactionException linkedAccount() {
        return InvalidTransactionException.removal(
                "accountLinks",
                "Resolve linked holdings, payments or debt before deleting this account.");
    }

    private void invalidateSnapshotsFrom(Long userId, java.time.LocalDate date) {
        netWorthRepository.deleteByUserIdAndSnapshotDateBetween(
                userId,
                date == null ? java.time.LocalDate.of(1, 1, 1) : date,
                ReportingClock.today());
    }

    /**
     * Permanently deletes an account along with all associated transactions.
     *
     * <p><strong>WARNING:</strong> This is a destructive operation that cannot be undone. All
     * transactions associated with this account will be permanently deleted. Historical data will
     * be lost.
     *
     * <p>This method first deletes all transactions associated with the account, then deletes the
     * account itself from the database.
     *
     * <p>Requirement: Delete account functionality - Permanently delete accounts
     *
     * <p>Requirement REQ-3.2: Authorization check - verify account ownership
     *
     * @param accountId the ID of the account to permanently delete
     * @param userId the ID of the user deleting the account (for authorization)
     * @param encryptionKey the AES-256 encryption key (required for authorization check)
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if accountId, userId, or encryptionKey is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "accountSummaries",
                            "netWorthSummary",
                            "assetAllocation",
                            "portfolioPerformance"
                        },
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation"
                        },
                        allEntries = true)
            })
    @SerializedFinancialWrite(userArgument = 1, suppressHistory = true)
    public void permanentDeleteAccount(Long accountId, Long userId) {
        log.warn(
                "Permanently deleting account {} and all its transactions: userId={}",
                accountId,
                userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Fetch account and verify ownership
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        requireDeletable(account);
        List<Transaction> movements =
                transactionRepository.findActiveForAccountDeletion(accountId, userId);
        if (movements.stream()
                .anyMatch(
                        t ->
                                t.getRealEstateId() != null
                                        || t.getAssetId() != null
                                        || t.getLiabilityId() != null
                                        || t.getTrancheId() != null)) {
            throw linkedAccount();
        }

        java.util.Set<String> reversedTransfers = new java.util.HashSet<>();
        for (Transaction transaction : movements) {
            if (transaction.getTransferId() != null
                    && !reversedTransfers.add(transaction.getTransferId())) continue;
            transactionService.getObject().deleteTransaction(transaction.getId(), userId);
        }
        attachmentRepository.deleteForAccountTransactions(userId, accountId);
        attachmentRepository.deleteByUserIdAndEntityTypeAndEntityId(
                userId, EntityType.ACCOUNT, accountId);
        searchTokenService.removeEntity("ACCOUNT", accountId);

        // Hard-delete every transaction referencing this account, including soft-deleted rows.
        // The transactions FK is ON DELETE RESTRICT, so any lingering soft-deleted transaction
        // would otherwise block the account delete with a foreign key violation.
        int deletedTransactions =
                transactionRepository.deleteAllByAccountIdIncludingDeleted(accountId);
        if (deletedTransactions > 0) {
            log.info(
                    "Deleted {} transactions associated with account {}",
                    deletedTransactions,
                    accountId);
        }

        accountRepository.delete(account);
        // The opening balance can affect net worth long before the first transaction, if any.
        invalidateSnapshotsFrom(userId, account.getOpeningDate());

        log.warn(
                "Account permanently deleted successfully: id={}, userId={}, transactionsDeleted={}",
                accountId,
                userId,
                deletedTransactions);
    }

    /**
     * Retrieves a single account by ID.
     *
     * <p>Only the account owner can retrieve the account. Sensitive fields are decrypted.
     *
     * <p>Requirement REQ-2.2.1: Retrieve account details
     *
     * <p>Requirement REQ-3.2: Authorization check - verify account ownership
     *
     * @param accountId the ID of the account to retrieve
     * @param userId the ID of the user retrieving the account (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return the account with decrypted data
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public AccountResponse getAccountById(Long accountId, Long userId) {
        log.debug("Retrieving account {}: userId={}", accountId, userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Fetch account and verify ownership (Requirement 3.2: Authorization)
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));

        // Decrypt and return response
        return toResponseWithDecryption(account);
    }

    /**
     * Retrieves all active accounts for a user.
     *
     * <p>Returns only active accounts (isActive = true). Sensitive fields are decrypted.
     *
     * <p>Requirement REQ-2.2.1: List all user accounts
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of active accounts with decrypted data (may be empty)
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public List<AccountResponse> getAccountsByUserId(Long userId) {
        log.debug("Retrieving all active accounts for user {}", userId);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Fetch active accounts only
        List<Account> accounts = accountRepository.findByUserIdAndIsActive(userId, true);

        log.debug("Found {} active accounts for user {}", accounts.size(), userId);

        // Decrypt and map to responses
        return accounts.stream()
                .map(account -> toResponseWithDecryption(account))
                .collect(Collectors.toList());
    }

    /**
     * Retrieves accounts for a user with optional filtering by active status.
     *
     * <p>Supports filtering by:
     *
     * <ul>
     *   <li>All accounts (isActive = null)
     *   <li>Active accounts only (isActive = true)
     *   <li>Closed/inactive accounts only (isActive = false)
     * </ul>
     *
     * <p>Requirement REQ-2.2.1: List user accounts with filtering
     *
     * @param userId the ID of the user
     * @param isActive filter by active status (null for all accounts)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of accounts matching the filter with decrypted data (may be empty)
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public List<AccountResponse> getAccountsByUserIdWithFilter(Long userId, Boolean isActive) {
        log.debug("Retrieving accounts for user {} with filter: isActive={}", userId, isActive);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Fetch accounts based on filter
        List<Account> accounts;
        if (isActive == null) {
            // Fetch all accounts (both active and inactive)
            accounts = accountRepository.findByUserIdAndDeletedDateIsNull(userId);
        } else {
            // Fetch accounts filtered by active status
            accounts = accountRepository.findByUserIdAndIsActive(userId, isActive);
        }

        log.debug(
                "Found {} accounts for user {} with filter isActive={}",
                accounts.size(),
                userId,
                isActive);

        // Decrypt and map to responses
        return accounts.stream()
                .map(account -> toResponseWithDecryption(account))
                .collect(Collectors.toList());
    }

    /**
     * Searches accounts with filters and pagination.
     *
     * <p>This method supports dynamic filtering and sorting through the search criteria. All
     * filtering is done at the database level for efficiency.
     *
     * <p><strong>Supported Filters:</strong>
     *
     * <ul>
     *   <li>keyword - Search in account name (case-insensitive)
     *   <li>type - Filter by account type
     *   <li>currency - Filter by currency code
     *   <li>isActive - Filter by active status
     *   <li>balanceMin - Filter by minimum balance
     *   <li>balanceMax - Filter by maximum balance
     *   <li>institution - Filter by institution name
     * </ul>
     *
     * @param userId the ID of the user
     * @param criteria the search criteria (all fields optional)
     * @param pageable pagination and sorting parameters (page number, size, sort)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return page of accounts matching criteria with decrypted data
     * @throws IllegalArgumentException if userId, criteria, pageable, or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public Page<AccountResponse> searchAccounts(
            Long userId, AccountSearchCriteria criteria, Pageable pageable) {

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (criteria == null) {
            throw new IllegalArgumentException("Search criteria cannot be null");
        }
        if (pageable == null) {
            throw new IllegalArgumentException("Pageable cannot be null");
        }

        // Build dynamic specification. Balance is an AES-encrypted column, so balance filtering
        // and balance/name sorting cannot run at the DB level (ciphertext comparisons are
        // meaningless). All such work is done in-memory below on decrypted responses.
        Specification<Account> spec = AccountSpecification.buildSpecification(userId, criteria);

        List<AccountResponse> results =
                accountRepository.findAll(spec).stream()
                        .map(account -> toResponseWithDecryption(account))
                        .collect(Collectors.toList());

        // Match decrypted account details before pagination.
        if (criteria.getKeyword() != null && !criteria.getKeyword().trim().isEmpty()) {
            String keyword = criteria.getKeyword();
            boolean keywordRegex = criteria.isKeywordRegex();
            results =
                    results.stream()
                            .filter(
                                    res ->
                                            org.openfinance.util.RegexSearchUtil.matchesAny(
                                                    keyword,
                                                    keywordRegex,
                                                    res.getName(),
                                                    res.getDescription(),
                                                    res.getAccountNumber(),
                                                    res.getInstitution() == null
                                                            ? null
                                                            : res.getInstitution().getName()))
                            .collect(Collectors.toList());
        }

        results =
                results.stream()
                        .filter(
                                res ->
                                        AmountComparison.matches(
                                                comparisonBalance(
                                                        res, criteria.getAmountCurrencyMode()),
                                                criteria.getBalanceMin(),
                                                criteria.getBalanceMax(),
                                                criteria.getBalanceExact()))
                        .collect(Collectors.toList());
        if (Boolean.TRUE.equals(criteria.getLowBalance())) {
            BigDecimal threshold = businessRules.getAccounts().getLowBalanceThreshold();
            results =
                    results.stream()
                            .filter(
                                    res ->
                                            comparisonBalance(res, AmountCurrencyMode.BASE) != null
                                                    && comparisonBalance(
                                                                            res,
                                                                            AmountCurrencyMode.BASE)
                                                                    .compareTo(threshold)
                                                            < 0)
                            .collect(Collectors.toList());
        }

        if (pageable.isUnpaged()) return new PageImpl<>(results);

        // Sort in-memory: balance and name are encrypted (DB ORDER BY would sort ciphertext);
        // createdAt is handled here too so all requested sorts are applied consistently.
        Comparator<AccountResponse> comparator =
                buildAccountComparator(pageable.getSort(), criteria.getAmountCurrencyMode());
        if (comparator != null) {
            results = new ArrayList<>(results);
            results.sort(
                    comparator.thenComparing(
                            AccountResponse::getId,
                            Comparator.nullsLast(Comparator.naturalOrder())));
        }

        // Manual pagination over the fully filtered/sorted list
        int start = (int) pageable.getOffset();
        int end = Math.min(start + pageable.getPageSize(), results.size());
        List<AccountResponse> pageContent = start <= end ? results.subList(start, end) : List.of();

        log.debug(
                "Found {} accounts (page offset {}, size {}, total {})",
                pageContent.size(),
                start,
                pageable.getPageSize(),
                results.size());

        return new org.springframework.data.domain.PageImpl<>(
                pageContent, pageable, results.size());
    }

    @Transactional(readOnly = true)
    public PortfolioTotals.Accounts totals(Long userId, AccountSearchCriteria criteria) {
        return PortfolioTotalsCalculator.accounts(
                searchAccounts(userId, criteria, Pageable.unpaged()).getContent(),
                defaultCurrencyProvider.resolveForUser(userId));
    }

    /** Comparable account-card value, including portfolio holdings and available conversions. */
    public static BigDecimal comparisonBalance(AccountResponse res, AmountCurrencyMode mode) {
        return AmountComparison.select(
                res.getBalance(),
                res.getCurrency(),
                res.getBalanceInBaseCurrency(),
                res.getBaseCurrency(),
                res.getIsConverted(),
                mode);
    }

    /**
     * Builds an in-memory comparator from the requested sort orders. Supports {@code balance}
     * (compared in the selected currency), {@code name} (case-insensitive) and {@code createdAt}.
     * Returns {@code null} when no supported sort order is present.
     */
    private static Comparator<AccountResponse> buildAccountComparator(
            org.springframework.data.domain.Sort sort, AmountCurrencyMode mode) {
        Comparator<AccountResponse> comparator = null;
        for (org.springframework.data.domain.Sort.Order order : sort) {
            Comparator<AccountResponse> next;
            switch (order.getProperty()) {
                case "balance":
                case "balanceInBaseCurrency":
                    next =
                            AmountComparison.comparator(
                                    res -> comparisonBalance(res, mode), order.isAscending());
                    comparator = comparator == null ? next : comparator.thenComparing(next);
                    continue;
                case "name":
                    next =
                            Comparator.<AccountResponse, String>comparing(
                                    res -> res.getName() == null ? "" : res.getName(),
                                    String.CASE_INSENSITIVE_ORDER);
                    break;
                case "createdAt":
                    next =
                            Comparator.comparing(
                                    AccountResponse::getCreatedAt,
                                    Comparator.nullsLast(Comparator.naturalOrder()));
                    break;
                default:
                    continue;
            }
            if (order.isDescending()) {
                next = next.reversed();
            }
            comparator = (comparator == null) ? next : comparator.thenComparing(next);
        }
        return comparator;
    }

    /**
     * Retrieves the current balance of an account.
     *
     * <p>Requirement REQ-2.2.5: Get account balance
     *
     * @param accountId the ID of the account
     * @param userId the ID of the user (for authorization)
     * @return the current balance
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if accountId or userId is null
     */
    @Transactional(readOnly = true)
    public java.math.BigDecimal getAccountBalance(Long accountId, Long userId) {
        log.debug("Retrieving balance for account {}: userId={}", accountId, userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Fetch account and verify ownership
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));

        return account.getBalance();
    }

    /**
     * Recalculates the account balance based on its opening balance and all non-deleted
     * transactions.
     *
     * <p>Sums all transaction amounts (income - expense) and adds to the openingBalance. This is
     * used to ensure the stored balance is in sync with transactions, particularly after bulk
     * operations like imports.
     *
     * <p>Requirement REQ-2.2.5: Account balance calculation
     *
     * @param accountId the account ID
     * @param userId the user ID (for authorization)
     * @return the updated account response
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "accountSummaries",
                            "netWorthSummary",
                            "assetAllocation",
                            "portfolioPerformance"
                        },
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation"
                        },
                        allEntries = true)
            })
    public AccountResponse recalculateBalance(Long accountId, Long userId) {
        log.info("Recalculating balance for account {}: userId={}", accountId, userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Fetch account and verify ownership
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));

        // Calculate balance from transactions in Java (SQL SUM cannot operate on
        // encrypted amounts)
        List<Transaction> transactions = transactionRepository.findActiveByAccountId(accountId);
        for (org.openfinance.entity.Asset asset : assetRepository.findByAccountId(accountId)) {
            if (asset.getType() == org.openfinance.entity.AssetType.REAL_ESTATE) continue;
            if (asset.getImportSource() == null && asset.getImportOpeningQuantity() == null)
                continue;
            org.openfinance.util.InvestmentHoldings.update(
                    asset,
                    InvestmentTransfer.withCosts(asset, transactions, transactionRepository));
            assetRepository.save(asset);
        }
        java.math.BigDecimal transactionsBalance =
                transactions.stream()
                        .map(
                                t -> {
                                    if (t.getBalanceAmount() == null)
                                        return java.math.BigDecimal.ZERO;
                                    return t.getType() == TransactionType.INCOME
                                            ? t.getBalanceAmount()
                                            : t.getBalanceAmount().negate();
                                })
                        .reduce(java.math.BigDecimal.ZERO, java.math.BigDecimal::add);

        // Final balance = openingBalance + transactionsBalance
        java.math.BigDecimal newBalance = account.getOpeningBalance().add(transactionsBalance);

        log.info("Recalculated balance for account {}", accountId);

        // Update and save
        account.setBalance(newBalance);
        Account savedAccount = accountRepository.save(account);

        return toResponseWithDecryption(savedAccount);
    }

    /**
     * Helper method to decrypt sensitive fields and map to response DTO.
     *
     * @param account the account entity with encrypted fields
     * @param encryptionKey the encryption key for decryption
     * @return the account response with decrypted fields
     */
    private AccountResponse toResponseWithDecryption(Account account) {
        // Fields already decrypted by JPA converter
        AccountResponse response = accountMapper.toResponse(account);
        response.setName(account.getName());
        response.setDescription(account.getDescription());
        response.setAccountNumber(account.getAccountNumber());

        // Set institution info if present
        if (account.getInstitution() != null) {
            response.setInstitution(
                    AccountResponse.InstitutionInfo.builder()
                            .id(account.getInstitution().getId())
                            .name(account.getInstitution().getName())
                            .bic(account.getInstitution().getBic())
                            .country(account.getInstitution().getCountry())
                            .logo(account.getInstitution().getLogo())
                            .build());
        }

        // An account association is not a cash payment. Only financial holdings belong in a
        // portfolio total; a linked car or property must never inflate spendable cash.
        List<org.openfinance.entity.Asset> linkedAssets =
                account.holdsInvestments()
                        ? assetRepository.findByAccountId(account.getId())
                        : List.of();
        java.math.BigDecimal assetsTotalValue =
                linkedAssets.stream()
                        .filter(asset -> asset.getSoldDate() == null)
                        .filter(
                                asset ->
                                        asset.getPurchaseDate() == null
                                                || !asset.getPurchaseDate()
                                                        .isAfter(ReportingClock.today()))
                        .filter(
                                asset ->
                                        asset.getAcquisitionType()
                                                != org.openfinance.entity.AcquisitionType.PLANNED)
                        .filter(asset -> asset.getType().isFinancialHolding())
                        .map(asset -> convertAssetValueToAccountCurrency(asset, account))
                        .reduce(java.math.BigDecimal.ZERO, java.math.BigDecimal::add);

        java.math.BigDecimal totalBalance =
                account.holdsInvestments()
                        ? account.getBalance().add(assetsTotalValue)
                        : account.getBalance();
        // Expose the raw balance (without linked assets) so edit forms don't double it.
        response.setLiabilityConvertedAt(account.getLiabilityConvertedAt());
        response.setOwnBalance(account.getBalance());
        response.setHoldingsValue(assetsTotalValue);
        response.setBalance(totalBalance);

        // Populate currency conversion metadata (Requirement REQ-3.1, REQ-3.5)
        populateConversionFields(
                response, account.getUserId(), account.getCurrency(), totalBalance);

        return response;
    }

    /**
     * Converts a linked asset's total value from its own currency into the account currency.
     *
     * <p>A missing conversion makes the total unavailable; unlike currencies must never be added.
     *
     * @param asset the linked asset whose value should be converted
     * @param account the account providing the target currency
     * @return the asset value expressed in the account's currency
     */
    private java.math.BigDecimal convertAssetValueToAccountCurrency(
            org.openfinance.entity.Asset asset, Account account) {
        java.math.BigDecimal value = asset.getTotalValue();
        if (value == null) {
            return java.math.BigDecimal.ZERO;
        }
        String assetCurrency = asset.getCurrency();
        String accountCurrency = account.getCurrency();
        if (value.signum() == 0) return value;
        if (assetCurrency != null && assetCurrency.equalsIgnoreCase(accountCurrency)) {
            return value;
        }
        try {
            java.math.BigDecimal converted =
                    exchangeRateService.convert(value, assetCurrency, accountCurrency);
            if (converted == null)
                throw new IllegalStateException("Converted value is unavailable");
            return converted;
        } catch (Exception e) {
            throw new org.openfinance.exception.ExchangeRateUnavailableException(
                    assetCurrency, accountCurrency, e);
        }
    }

    /**
     * Populates currency conversion metadata fields on an AccountResponse.
     *
     * <p>Fetches the user's base currency from the database, then attempts to convert the given
     * native amount to the base currency using {@link ExchangeRateService}. On failure, falls back
     * to the native amount with {@code isConverted=false}.
     *
     * <p>Also performs secondary currency conversion when the user has a secondary currency
     * configured and it differs from the native currency. Secondary conversion failure sets the
     * secondary fields to null without affecting base conversion.
     *
     * <p>Requirement REQ-3.1: AccountService populates conversion fields
     *
     * <p>Requirement REQ-3.5: Graceful fallback when conversion unavailable
     *
     * <p>Requirement REQ-3.6: isConverted semantics
     *
     * <p>Requirement REQ-4.1, REQ-4.5, REQ-4.6: Secondary conversion logic
     *
     * @param response the response DTO to populate
     * @param userId the ID of the account owner (used to look up base currency)
     * @param nativeCurrency the account's native currency code (ISO 4217)
     * @param nativeAmount the native balance amount
     */
    private void populateConversionFields(
            AccountResponse response, Long userId, String nativeCurrency, BigDecimal nativeAmount) {
        CurrencyConversionHelper.ConversionResult r =
                currencyConversionHelper.convert(
                        userId, nativeCurrency, nativeAmount, true, null, "account");
        response.setBaseCurrency(r.baseCurrency());
        response.setBalanceInBaseCurrency(r.amountInBaseCurrency());
        response.setExchangeRate(r.exchangeRate());
        response.setIsConverted(r.converted());
        if (r.secondaryCurrency() != null) {
            response.setSecondaryCurrency(r.secondaryCurrency());
            response.setBalanceInSecondaryCurrency(r.amountInSecondaryCurrency());
            response.setSecondaryExchangeRate(r.secondaryExchangeRate());
        }
    }

    /**
     * Resolves the user's base currency, delegating to {@link DefaultCurrencyProvider} (which falls
     * back to the application default when the user has no configured base currency).
     *
     * @param userId the user ID
     * @return the user's base currency or the application default
     */
    private String resolveBaseCurrency(Long userId) {
        return defaultCurrencyProvider.resolveForUser(userId);
    }

    /**
     * Retrieves the balance history for an account over time.
     *
     * <p>Calculates daily balance by aggregating transactions for each day starting from the
     * account's opening date. The balance is calculated cumulatively from the opening balance.
     *
     * <p>Requirement REQ-2.6.1.2: Account Balance Tracking - Historical snapshots
     *
     * @param accountId the ID of the account
     * @param userId the ID of the user (for authorization)
     * @param period the time period: "1M", "3M", "6M", "1Y", "ALL"
     * @param encryptionKey the AES-256 encryption key (for decrypting account name)
     * @return list of balance history points (date, balance)
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null or invalid
     */
    @Transactional(readOnly = true)
    public List<org.openfinance.dto.BalanceHistoryPoint> getAccountBalanceHistory(
            Long accountId, Long userId, String period) {
        log.debug(
                "Retrieving balance history for account {}: userId={}, period={}",
                accountId,
                userId,
                period);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (period == null || period.isBlank()) {
            throw new IllegalArgumentException("Period cannot be null or empty");
        }
        // Fetch account and verify ownership
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));

        // Calculate start date based on period
        java.time.LocalDate startDate = calculateStartDate(period, account.getOpeningDate());

        return calculateBalanceHistory(account, startDate, ReportingClock.today());
    }

    /** Closing cash balances for an inclusive date range, excluding linked asset valuations. */
    @Transactional(readOnly = true)
    public List<org.openfinance.dto.BalanceHistoryPoint> getAccountBalanceHistory(
            Long accountId,
            Long userId,
            java.time.LocalDate startDate,
            java.time.LocalDate endDate) {
        if (accountId == null
                || userId == null
                || startDate == null
                || endDate == null
                || startDate.isAfter(endDate)) {
            throw new IllegalArgumentException("A valid account, user and date range are required");
        }
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        return calculateBalanceHistory(account, startDate, endDate);
    }

    @Transactional(readOnly = true)
    public List<org.openfinance.dto.AccountBalanceHistoryResponse>
            getAccountBalanceHistoryForDisplay(Long accountId, Long userId, String period) {
        List<org.openfinance.dto.BalanceHistoryPoint> history =
                getAccountBalanceHistory(accountId, userId, period);
        Account account =
                accountRepository
                        .findByIdAndUserId(accountId, userId)
                        .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        return history.stream()
                .map(
                        point -> {
                            AccountCurrencyService.Position nativePosition =
                                    accountCurrencyService.historicalPosition(
                                            account, point.balance(), point.date(), userId);
                            CurrencyConversionHelper.ConversionResult converted =
                                    currencyConversionHelper.convert(
                                            userId,
                                            nativePosition.currency(),
                                            nativePosition.amount(),
                                            true,
                                            null,
                                            "account balance history",
                                            point.date());
                            return new org.openfinance.dto.AccountBalanceHistoryResponse(
                                    point.date(),
                                    nativePosition.amount(),
                                    nativePosition.currency(),
                                    converted.amountInBaseCurrency(),
                                    converted.baseCurrency(),
                                    converted.exchangeRate(),
                                    converted.converted(),
                                    converted.amountInSecondaryCurrency(),
                                    converted.secondaryCurrency(),
                                    converted.secondaryExchangeRate());
                        })
                .toList();
    }

    public record CashMovement(
            java.time.LocalDate date, BigDecimal balanceDelta, boolean interestCredit) {
        public CashMovement(java.time.LocalDate date, BigDecimal balanceDelta) {
            this(date, balanceDelta, false);
        }
    }

    /** Exact booked cash movements for interest value dates, without exposing mutable entities. */
    @Transactional(readOnly = true)
    public List<CashMovement> getCashMovements(
            Long accountId,
            Long userId,
            java.time.LocalDate startDate,
            java.time.LocalDate endDate) {
        accountRepository
                .findByIdAndUserId(accountId, userId)
                .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
        return transactionRepository
                .findByAccountIdAndTransactionDateBetweenOrderByTransactionDateAsc(
                        accountId, startDate, endDate)
                .stream()
                .map(
                        transaction ->
                                new CashMovement(
                                        transaction.getDate(),
                                        transaction.getType()
                                                        == org.openfinance.entity.TransactionType
                                                                .EXPENSE
                                                ? transaction.getBalanceAmount().negate()
                                                : transaction.getBalanceAmount(),
                                        transaction.getType()
                                                        == org.openfinance.entity.TransactionType
                                                                .INCOME
                                                && transaction.getMovementType()
                                                        == org.openfinance.entity.MovementType
                                                                .INTEREST))
                .toList();
    }

    private List<org.openfinance.dto.BalanceHistoryPoint> calculateBalanceHistory(
            Account account, java.time.LocalDate startDate, java.time.LocalDate endDate) {
        Long accountId = account.getId();
        if (account.getOpeningDate().isAfter(endDate)) return List.of();

        // Get transactions for the account within the date range
        List<org.openfinance.entity.Transaction> transactions =
                transactionRepository
                        .findByAccountIdAndTransactionDateBetweenOrderByTransactionDateAsc(
                                accountId, account.getOpeningDate(), endDate);

        // Calculate daily balances
        java.math.BigDecimal openingBalance = account.getOpeningBalance();
        java.math.BigDecimal runningBalance = openingBalance;

        // Map to store total transaction amount per day
        java.util.Map<java.time.LocalDate, java.math.BigDecimal> dailyTxAmounts =
                new java.util.LinkedHashMap<>();

        // First, sum up all transaction amounts by date
        for (org.openfinance.entity.Transaction transaction : transactions) {
            java.time.LocalDate txDate = transaction.getDate();
            java.math.BigDecimal txAmount = transaction.getBalanceAmount();

            if (transaction.getType() == org.openfinance.entity.TransactionType.EXPENSE) {
                txAmount = txAmount.negate();
            }

            dailyTxAmounts.merge(
                    txDate, txAmount, (existing, newAmount) -> existing.add(newAmount));
        }

        // Now calculate running balance for each day
        java.util.Map<java.time.LocalDate, java.math.BigDecimal> dailyBalances =
                new java.util.LinkedHashMap<>();

        // Add opening date balance
        java.time.LocalDate firstDate =
                startDate.isBefore(account.getOpeningDate()) ? account.getOpeningDate() : startDate;
        dailyBalances.put(firstDate, openingBalance);

        // Process each day in order
        for (java.util.Map.Entry<java.time.LocalDate, java.math.BigDecimal> entry :
                dailyTxAmounts.entrySet()) {
            java.time.LocalDate txDate = entry.getKey();
            java.math.BigDecimal dayTotal = entry.getValue();

            // Add the day's total to running balance
            runningBalance = runningBalance.add(dayTotal);
            dailyBalances.put(txDate.isBefore(firstDate) ? firstDate : txDate, runningBalance);
        }

        if (account.getLiabilityConvertedAt() != null
                && !account.getLiabilityConvertedAt().isAfter(endDate)) {
            dailyBalances.put(
                    account.getLiabilityConvertedAt().isBefore(firstDate)
                            ? firstDate
                            : account.getLiabilityConvertedAt(),
                    BigDecimal.ZERO);
        }

        // Convert to list sorted by date
        List<org.openfinance.dto.BalanceHistoryPoint> history =
                dailyBalances.entrySet().stream()
                        .sorted(java.util.Map.Entry.comparingByKey())
                        .map(
                                entry ->
                                        new org.openfinance.dto.BalanceHistoryPoint(
                                                entry.getKey(), entry.getValue()))
                        .collect(java.util.stream.Collectors.toList());

        log.debug("Found {} balance history points for account {}", history.size(), accountId);

        return history;
    }

    /**
     * Returns a lightweight summary list of accounts for the given user.
     *
     * <p>This method is optimised for high-volume list use-cases where only the most essential
     * account fields are required. It reuses the existing {@link #getAccountsByUserIdWithFilter}
     * fetch but maps results to the smaller {@link AccountSummaryResponse} projection, avoiding the
     * full currency-conversion and institution-info resolution that {@link
     * #toResponseWithDecryption} performs.
     *
     * <p>Requirement TASK-14.1.3: Sparse fieldsets / summary projection.
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting account names
     * @return list of lightweight account summaries (may be empty)
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public List<AccountSummaryResponse> getAccountsSummary(Long userId) {
        log.debug("Retrieving account summaries for user {}", userId);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Fetch active accounts only for the summary view
        List<Account> accounts = accountRepository.findByUserIdAndIsActive(userId, true);

        log.debug("Found {} active accounts for summary (userId={})", accounts.size(), userId);

        return accounts.stream()
                .map(
                        account -> {
                            String decryptedName = account.getName();
                            String institutionName =
                                    (account.getInstitution() != null)
                                            ? account.getInstitution().getName()
                                            : null;
                            return AccountSummaryResponse.builder()
                                    .id(account.getId())
                                    .name(decryptedName)
                                    .type(
                                            account.getType() != null
                                                    ? account.getType().name()
                                                    : null)
                                    .currency(account.getCurrency())
                                    .balance(account.getBalance())
                                    .isActive(Boolean.TRUE.equals(account.getIsActive()))
                                    .institutionName(institutionName)
                                    .build();
                        })
                .collect(Collectors.toList());
    }

    /** Calculate start date based on period string. */
    private java.time.LocalDate calculateStartDate(String period, java.time.LocalDate openingDate) {
        return org.openfinance.util.HistoricalPeriod.startDate(
                period, ReportingClock.today(), openingDate);
    }

    private void indexAccountSearchTokens(Account account, String name, String description) {
        try {
            SecretKey key = org.openfinance.security.EncryptionContext.getKey();
            if (key == null) {
                return;
            }
            SecretKey searchKey = searchTokenService.deriveSearchKey(key);
            searchTokenService.indexEntity(
                    account.getUserId(),
                    "ACCOUNT",
                    account.getId(),
                    java.util.List.of(
                            new String[] {"name", name}, new String[] {"description", description}),
                    searchKey);
        } catch (Exception e) {
            log.warn(
                    "Failed to index account {} search tokens: {}",
                    account.getId(),
                    e.getMessage());
        }
    }
}
