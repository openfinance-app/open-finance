package org.openfinance.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.List;
import java.util.Map;
import java.util.function.Predicate;
import java.util.stream.Collectors;
import javax.crypto.SecretKey;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.MetadataUpdateRequest;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.TransactionSplitRequest;
import org.openfinance.dto.TransactionSplitResponse;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.entity.Account;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.Liability;
import org.openfinance.entity.LiabilityTranche;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.TrancheStatus;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.AccountNotFoundException;
import org.openfinance.exception.AssetNotFoundException;
import org.openfinance.exception.CategoryNotFoundException;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.exception.LiabilityNotFoundException;
import org.openfinance.exception.RealEstatePropertyNotFoundException;
import org.openfinance.exception.TransactionNotFoundException;
import org.openfinance.mapper.TransactionMapper;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.LiabilityTrancheRepository;
import org.openfinance.repository.NetWorthRepository;
import org.openfinance.repository.PayeeRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.service.history.ReversibleOperation;
import org.openfinance.util.LoanPostingPolicy;
import org.openfinance.util.PrincipalLegs;
import org.openfinance.util.RegexSearchUtil;
import org.openfinance.util.ReportingClock;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Caching;
import org.springframework.context.MessageSource;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service layer for managing financial transactions.
 *
 * <p>This service handles business logic for transaction CRUD operations, including:
 *
 * <ul>
 *   <li>Creating new transactions with encrypted sensitive fields
 *   <li>Updating existing transactions
 *   <li>Soft-deleting transactions (setting isDeleted = true)
 *   <li>Retrieving transactions with decrypted data
 *   <li>Managing transfer transactions between accounts
 * </ul>
 *
 * <p><strong>Security Note:</strong> The {@code description} and {@code notes} fields are encrypted
 * before storing in the database and decrypted when reading. The encryption key must be provided by
 * the caller (typically from the user's session after authentication).
 *
 * <p><strong>Validation:</strong> The service validates:
 *
 * <ul>
 *   <li>Account ownership - user must own the account(s)
 *   <li>Transfer accounts - must be different accounts
 *   <li>Transfer category - transfers should not have categories
 * </ul>
 *
 * <p>Requirement REQ-2.4.1: Transaction Management - CRUD operations for financial transactions
 *
 * <p>Requirement REQ-2.4.1.1: Create transactions with validation
 *
 * <p>Requirement REQ-2.4.1.2: Update transactions
 *
 * <p>Requirement REQ-2.4.1.3: Soft delete transactions
 *
 * <p>Requirement REQ-2.18: Data encryption at rest for sensitive fields
 *
 * <p>Requirement REQ-3.2: Authorization - Users can only access their own transactions
 *
 * @see org.openfinance.entity.Transaction
 * @see org.openfinance.dto.TransactionRequest
 * @see org.openfinance.dto.TransactionResponse
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class TransactionService {

    private final TransactionRepository transactionRepository;
    private final AccountRepository accountRepository;
    private final CategoryRepository categoryRepository;
    private final PayeeRepository payeeRepository;
    private final CurrencyRepository currencyRepository;
    private final TransactionMapper transactionMapper;
    private final EncryptionService encryptionService;
    private final BudgetAlertService budgetAlertService;
    private final TransactionSplitService transactionSplitService;
    private final SplitTransferService splitTransferService;
    private final UserRepository userRepository;
    private final ExchangeRateService exchangeRateService;
    private final JdbcTemplate jdbcTemplate;
    private final MessageSource messageSource;
    private final NetWorthRepository netWorthRepository;
    private final OperationHistoryService operationHistoryService;
    private final SearchTokenService searchTokenService;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final CurrencyConversionHelper currencyConversionHelper;
    private final AccountCurrencyService accountCurrencyService;
    private final LiabilityRepository liabilityRepository;
    private final LiabilityTrancheRepository liabilityTrancheRepository;
    private final LiabilityTrancheService liabilityTrancheService;
    private final RealEstateService realEstateService;
    private final AssetService assetService;
    private final ImportedInvestmentService investmentImportService;
    private final InvestmentMovementService investmentMovementService;
    private final AssetRepository assetRepository;
    private final RealEstateRepository realEstateRepository;

    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.UPDATE,
            userArgument = 0)
    public void confirmBankSync(Long userId, List<Long> ids) {
        transactionRepository.confirmBankSync(userId, ids);
    }

    /**
     * Creates a new transaction for the specified user.
     *
     * <p>The transaction description and notes are encrypted before storing in the database. The
     * encryption key must be derived from the user's master password.
     *
     * <p>Validates:
     *
     * <ul>
     *   <li>Account ownership
     *   <li>For TRANSFER: toAccountId is provided and different from accountId
     *   <li>For TRANSFER: categoryId is null
     * </ul>
     *
     * <p>Requirement REQ-2.4.1.1: Create new transaction with encrypted sensitive data
     *
     * @param userId the ID of the user creating the transaction
     * @param request the transaction creation request containing transaction details
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the created transaction with decrypted data
     * @throws IllegalArgumentException if userId, request, or encryptionKey is null
     * @throws InvalidTransactionException if validation fails
     * @throws AccountNotFoundException if account doesn't exist or doesn't belong to user
     * @throws CategoryNotFoundException if category doesn't exist or doesn't belong to user
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {"dashboardSummary", "accountSummaries", "netWorthSummary"},
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        allEntries = true),
                @CacheEvict(value = "borrowingCapacity", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.CREATE,
            userArgument = 0,
            idArgument = -1)
    public TransactionResponse createTransaction(Long userId, TransactionRequest request) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Transaction request cannot be null");
        }
        log.debug(
                "Creating transaction for user {}: type={}, accountId={}, amount={}",
                userId,
                request.getType(),
                request.getAccountId(),
                request.getAmount());

        // Validate the transaction request
        validateTransactionRequest(userId, request);

        // REQ-SPL-1.5: Validate splits if provided (only for INCOME/EXPENSE)
        transactionSplitService.validateSplits(
                request.getAmount(), request.getType(), request.getSplits());

        // TRANSFER type should use createTransfer() method instead
        if (request.getType() == TransactionType.TRANSFER) {
            throw new InvalidTransactionException(
                    "TRANSFER transactions must be created using createTransfer() method");
        }

        // Auto-fill category from payee if not specified (REQ-CAT-5.1)
        if (request.getCategoryId() == null
                && (request.getSplits() == null || request.getSplits().isEmpty())
                && request.getPayee() != null
                && !request.getPayee().isBlank()) {
            // Name is encrypted — fetch all payees and match in Java
            var payee =
                    payeeRepository.findAllByUser(userId).stream()
                            .filter(
                                    p ->
                                            p.getName() != null
                                                    && p.getName()
                                                            .equalsIgnoreCase(
                                                                    request.getPayee().trim()))
                            .findFirst()
                            .orElse(null);
            if (payee != null && payee.getDefaultCategory() != null) {
                log.info(
                        "Auto-filling category {} from payee {}",
                        payee.getDefaultCategory().getId(),
                        payee.getName());
                request.setCategoryId(payee.getDefaultCategory().getId());
                validateTransactionRequest(userId, request);
            }
        }

        // Map request to entity
        Transaction transaction = transactionMapper.toEntity(request);
        transaction.setUserId(userId);
        setValuationChange(transaction, request, null);

        // Resolve or create Payee entity and link
        resolveAndLinkPayee(transaction, userId);

        // Link Currency entity
        resolveAndLinkCurrency(transaction);

        applyConversionFields(transaction, request);
        applyInvestment(transaction, request, null);
        accountCurrencyService.book(transaction, userId);

        // Encrypt sensitive fields (Requirement 2.18: Encryption at rest)
        encryptSensitiveFields(transaction, request);

        // Save to database
        Transaction savedTransaction = transactionRepository.save(transaction);

        // Index in FTS for full-text search
        indexTransactionInFts(
                savedTransaction.getId(),
                userId,
                request.getDescription(),
                request.getNotes(),
                savedTransaction.getTags(),
                savedTransaction.getPayee());

        // Save split lines if provided (REQ-SPL-2.1)
        if (request.getSplits() != null && !request.getSplits().isEmpty()) {
            replaceSplits(savedTransaction, request.getSplits(), false);
        }

        // Update account balance (Requirement 2.2.5: Account balance calculation)
        Account account =
                accountRepository
                        .findByIdAndUserId(request.getAccountId(), userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                request.getAccountId(), userId));

        // Ensure opening_date <= transaction date so net worth backfill uses this
        // account
        LocalDate txDate = request.getDate();
        if (txDate != null) {
            LocalDate currentOpening = account.getOpeningDate();
            if (currentOpening == null || txDate.isBefore(currentOpening)) {
                account.setOpeningDate(txDate);
                log.info(
                        "Updated opening_date for account {} from {} to {} (new transaction)",
                        account.getId(),
                        currentOpening,
                        txDate);
            }
        }

        if (request.getType() == TransactionType.INCOME) {
            // INCOME: add to account balance
            account.setBalance(account.getBalance().add(transaction.getBalanceAmount()));
        } else if (request.getType() == TransactionType.EXPENSE) {
            // EXPENSE: subtract from account balance
            account.setBalance(account.getBalance().subtract(transaction.getBalanceAmount()));
        }
        accountRepository.save(account);

        log.info(
                "Transaction created successfully: id={}, userId={}, type={}, accountId={}, balance updated",
                savedTransaction.getId(),
                userId,
                savedTransaction.getType(),
                savedTransaction.getAccountId());

        // Sync linked liability / property balances (Task 3)
        applyLinkedMovements(userId, savedTransaction, request);
        recalculateInvestment(null, savedTransaction);

        // Transparently invalidate net worth snapshots whose historical balance
        // calculation is affected by this transaction's date.
        invalidateSnapshotsFor(userId, savedTransaction.getDate());

        // Check budget alerts after transaction creation (Requirement REQ-2.9.4: Budget
        // alerts)
        try {
            budgetAlertService.checkBudgetAlertsAfterTransaction(userId);
        } catch (Exception e) {
            log.warn(
                    "Failed to check budget alerts after transaction {}: {}",
                    savedTransaction.getId(),
                    e.getMessage());
            // Don't fail transaction creation if alert checking fails
        }

        // Decrypt and return response with denormalized data
        TransactionResponse txResponse = toResponseWithDecryption(savedTransaction);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.TRANSACTION,
                savedTransaction.getId(),
                request.getDescription(),
                OperationType.CREATE,
                (Object) null,
                null);

        return txResponse;
    }

    private void replaceSplits(
            Transaction parent, List<TransactionSplitRequest> lines, boolean update) {
        if ((lines != null && lines.stream().anyMatch(line -> line.getToAccountId() != null))
                || (update && transactionSplitService.hasTransfers(parent.getId()))) {
            for (Transaction other : splitTransferService.replace(parent, lines)) {
                if (Boolean.TRUE.equals(other.getIsDeleted()))
                    removeTransactionFromFts(other.getId());
                else syncTransactionFts(other, other.getDescription(), other.getNotes());
            }
        } else {
            transactionSplitService.saveSplits(parent.getId(), lines);
        }
    }

    /** Keep the instruction's denomination stable across source-account currency changes. */
    public void prepareTransferInstruction(Long userId, TransactionRequest request) {
        String sourceCurrency =
                accountRepository
                        .findByIdAndUserId(request.getAccountId(), userId)
                        .orElseThrow()
                        .getCurrency();
        if (sourceCurrency.equalsIgnoreCase(request.getCurrency())) return;
        BigDecimal rate =
                exchangeRateService.getExchangeRate(
                        request.getCurrency(), sourceCurrency, request.getDate());
        request.setOriginalAmount(request.getAmount());
        request.setOriginalCurrency(request.getCurrency());
        request.setConversionRate(rate);
        request.setAmount(
                exchangeRateService.convert(
                        request.getAmount(),
                        request.getCurrency(),
                        sourceCurrency,
                        request.getDate()));
        request.setCurrency(sourceCurrency);
    }

    /**
     * Creates a transfer transaction between two accounts.
     *
     * <p>A transfer creates two linked transactions:
     *
     * <ul>
     *   <li><strong>Source transaction (EXPENSE):</strong> Money leaving the source account
     *   <li><strong>Destination transaction (INCOME):</strong> Money entering the destination
     *       account
     * </ul>
     *
     * Both transactions share a common {@code transferId} (UUID) to maintain the relationship.
     *
     * <p>The operation is atomic - both transactions are created within a single database
     * transaction. If either fails, both are rolled back.
     *
     * <p>Validates:
     *
     * <ul>
     *   <li>Both accounts exist and belong to the user
     *   <li>Source and destination accounts are different
     *   <li>Amount is positive
     *   <li>No category is specified (transfers are not categorized)
     * </ul>
     *
     * <p>Requirement REQ-2.4.1.4: Create transfer transactions with atomic operations
     *
     * <p>Requirement REQ-2.18: Encrypt description and notes fields
     *
     * @param userId the ID of the user creating the transfer
     * @param request the transfer request (must have type=TRANSFER, accountId, toAccountId, amount)
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the source transaction response with decrypted data (linked to destination via
     *     transferId)
     * @throws IllegalArgumentException if userId, request, or encryptionKey is null
     * @throws InvalidTransactionException if validation fails (same accounts, category provided,
     *     etc.)
     * @throws AccountNotFoundException if either account doesn't exist or doesn't belong to user
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {"dashboardSummary", "accountSummaries", "netWorthSummary"},
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        allEntries = true),
                @CacheEvict(value = "borrowingCapacity", allEntries = true)
            })
    @Transactional
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.CREATE,
            userArgument = 0,
            idArgument = -1)
    public TransactionResponse createTransfer(Long userId, TransactionRequest request) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Transaction request cannot be null");
        }
        if (request.getType() != TransactionType.TRANSFER) {
            throw new IllegalArgumentException("Transaction type must be TRANSFER");
        }

        log.debug(
                "Creating transfer for user {}: from account {} to account {}, amount={}",
                userId,
                request.getAccountId(),
                request.getToAccountId(),
                request.getAmount());

        // Validate the transfer request (checks accounts exist, are different, etc.)
        validateTransactionRequest(userId, request);

        // Generate a unique transfer ID to link the two transactions
        String transferId = java.util.UUID.randomUUID().toString();

        // Create source transaction (money leaving source account - EXPENSE)
        Transaction sourceTransaction = transactionMapper.toEntity(request);
        applyConversionFields(sourceTransaction, request);
        sourceTransaction.setUserId(userId);
        sourceTransaction.setType(TransactionType.EXPENSE);
        sourceTransaction.setTransferId(transferId);
        sourceTransaction.setCategoryId(null); // Transfers are not categorized
        resolveAndLinkPayee(sourceTransaction, userId);
        resolveAndLinkCurrency(sourceTransaction);
        encryptSensitiveFields(sourceTransaction, request);

        // Fetch accounts
        Account sourceAccount =
                accountRepository
                        .findByIdAndUserId(request.getAccountId(), userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                request.getAccountId(), userId));
        Account destAccount =
                accountRepository
                        .findByIdAndUserId(request.getToAccountId(), userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                request.getToAccountId(), userId));

        // Handle multi-currency transfer
        String sourceCurrency = defaultCurrencyProvider.resolve(sourceAccount.getCurrency());
        String destCurrency = defaultCurrencyProvider.resolve(destAccount.getCurrency());
        BigDecimal destAmount = request.getAmount();

        if (!sourceCurrency.equalsIgnoreCase(destCurrency)) {
            destAmount =
                    destCurrency.equalsIgnoreCase(request.getOriginalCurrency())
                            ? request.getOriginalAmount()
                            : exchangeRateService.convert(
                                    request.getAmount(),
                                    sourceCurrency,
                                    destCurrency,
                                    request.getDate());
        }

        // Create destination transaction (money entering destination account - INCOME)
        Transaction destinationTransaction = transactionMapper.toEntity(request);
        destinationTransaction.setUserId(userId);
        destinationTransaction.setAccountId(
                request.getToAccountId()); // Swap: destination becomes primary account
        destinationTransaction.setToAccountId(
                request.getAccountId()); // Original source becomes "toAccount"
        destinationTransaction.setType(TransactionType.INCOME);
        if (request.getImportedDestinationTags() != null) {
            destinationTransaction.setTags(
                    request.getImportedDestinationTags().isEmpty()
                            ? null
                            : request.getImportedDestinationTags());
        }

        destinationTransaction.setAmount(destAmount);
        destinationTransaction.setCurrency(destCurrency);
        retainTransferSourceAmount(destinationTransaction, sourceTransaction);
        destinationTransaction.setTransferId(transferId);
        destinationTransaction.setCategoryId(null); // Transfers are not categorized
        resolveAndLinkPayee(destinationTransaction, userId);
        resolveAndLinkCurrency(destinationTransaction);

        log.debug("Tracing description in createTransfer: input='{}'", request.getDescription());
        encryptSensitiveFields(destinationTransaction, request);
        String destinationDescription = request.getImportedDestinationDescription();
        if (destinationDescription != null) {
            destinationTransaction.setDescription(
                    destinationDescription.isBlank() ? null : destinationDescription);
        }
        String destinationNotes = request.getImportedDestinationNotes();
        if (destinationNotes != null) {
            destinationTransaction.setNotes(destinationNotes.isBlank() ? null : destinationNotes);
        }
        log.debug(
                "Tracing description after encryption in createTransfer: encrypted='{}'",
                destinationTransaction.getDescription());

        // Save both transactions atomically
        applyInvestment(sourceTransaction, request, null);
        destinationTransaction.setAssetId(null);
        accountCurrencyService.book(sourceTransaction, userId);
        accountCurrencyService.book(destinationTransaction, userId);
        Transaction savedSourceTransaction = transactionRepository.save(sourceTransaction);
        Transaction savedDestinationTransaction =
                transactionRepository.save(destinationTransaction);

        // Both recorded legs can be found by their statement label, payee and notes.
        syncTransactionFts(
                savedSourceTransaction,
                savedSourceTransaction.getDescription(),
                savedSourceTransaction.getNotes());
        syncTransactionFts(
                savedDestinationTransaction,
                savedDestinationTransaction.getDescription(),
                savedDestinationTransaction.getNotes());

        // Update account balances (Requirement 2.2.5: Account balance calculation)
        // Ensure opening_date <= transaction date so net worth backfill uses these
        // accounts
        LocalDate transferDate = request.getDate();
        if (transferDate != null) {
            LocalDate srcOpening = sourceAccount.getOpeningDate();
            if (srcOpening == null || transferDate.isBefore(srcOpening)) {
                sourceAccount.setOpeningDate(transferDate);
                log.info(
                        "Updated opening_date for source account {} from {} to {} (transfer)",
                        sourceAccount.getId(),
                        srcOpening,
                        transferDate);
            }
        }
        // Source account: subtract amount (money leaving)
        sourceAccount.setBalance(
                sourceAccount.getBalance().subtract(sourceTransaction.getBalanceAmount()));
        accountRepository.save(sourceAccount);

        if (transferDate != null) {
            LocalDate destOpening = destAccount.getOpeningDate();
            if (destOpening == null || transferDate.isBefore(destOpening)) {
                destAccount.setOpeningDate(transferDate);
                log.info(
                        "Updated opening_date for dest account {} from {} to {} (transfer)",
                        destAccount.getId(),
                        destOpening,
                        transferDate);
            }
        }
        // Destination account: add amount (money entering)
        destAccount.setBalance(
                destAccount.getBalance().add(destinationTransaction.getBalanceAmount()));
        accountRepository.save(destAccount);
        recalculateInvestment(null, savedSourceTransaction);

        log.info(
                "Transfer created successfully: transferId={}, userId={}, sourceId={}, destId={}, amount={}",
                transferId,
                userId,
                savedSourceTransaction.getId(),
                savedDestinationTransaction.getId(),
                request.getAmount());

        // Invalidate snapshots affected by this transfer's date
        invalidateSnapshotsFor(userId, request.getDate());

        operationHistoryService.record(
                userId,
                EntityType.TRANSACTION,
                savedSourceTransaction.getId(),
                request.getDescription(),
                OperationType.CREATE,
                (Object) null,
                null);
        // Return the source transaction response (client can query by transferId to get
        // both)
        return toResponseWithDecryption(savedSourceTransaction);
    }

    /**
     * Updates an existing transfer transaction atomically.
     *
     * <p>This method updates both sides of a transfer (source EXPENSE and destination INCOME) in a
     * single atomic transaction. Both transactions share the same transferId and will be updated
     * with the new values provided in the request.
     *
     * <p>The operation handles:
     *
     * <ul>
     *   <li>Account changes - reverses old account balances and applies to new accounts
     *   <li>Amount changes - updates both sides with the new amount
     *   <li>Date/description updates - applies to both transactions
     *   <li>Reconciliation status - applies to both transactions
     * </ul>
     *
     * <p>Validates:
     *
     * <ul>
     *   <li>Both accounts exist and belong to the user
     *   <li>Source and destination accounts are different
     *   <li>Amount is positive
     *   <li>User owns both transactions in the transfer
     * </ul>
     *
     * <p>Requirement REQ-2.4.1.4: Atomic transfer updates
     *
     * <p>Requirement REQ-2.18: Re-encrypt sensitive fields if changed
     *
     * @param transferId the transfer ID (UUID) linking the two transactions
     * @param userId the ID of the user updating the transfer
     * @param request the transfer update request with new values
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the updated source transaction response with decrypted data
     * @throws IllegalArgumentException if any parameter is null
     * @throws InvalidTransactionException if validation fails (same accounts, etc.)
     * @throws TransactionNotFoundException if transfer doesn't exist or doesn't belong to user
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {"dashboardSummary", "accountSummaries", "netWorthSummary"},
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        allEntries = true),
                @CacheEvict(value = "borrowingCapacity", allEntries = true)
            })
    @Transactional
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = -1)
    public TransactionResponse updateTransfer(
            String transferId, Long userId, TransferUpdateRequest request) {
        if (transferId == null || transferId.isBlank()) {
            throw new IllegalArgumentException("Transfer ID cannot be null or blank");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Transfer update request cannot be null");
        }
        log.debug(
                "Updating transfer {} for user {}: from account {} to account {}, amount={}",
                transferId,
                userId,
                request.getFromAccountId(),
                request.getToAccountId(),
                request.getAmount());

        // Find both transactions in the transfer
        List<Transaction> linkedTransactions = transactionRepository.findByTransferId(transferId);

        if (linkedTransactions.size() == 1
                && userId.equals(linkedTransactions.getFirst().getUserId())
                && transactionSplitService
                        .owningSplit(linkedTransactions.getFirst().getId(), userId)
                        .isPresent()) {
            throw InvalidTransactionException.splitPosting();
        }
        if (linkedTransactions.size() != 2) {
            throw new TransactionNotFoundException(
                    "Transfer not found or corrupted: expected 2 transactions but found "
                            + linkedTransactions.size());
        }

        // Verify user owns both transactions
        for (Transaction t : linkedTransactions) {
            if (!t.getUserId().equals(userId)) {
                throw new TransactionNotFoundException(
                        "Transfer " + transferId + " not found or access denied");
            }
        }

        // Identify source (EXPENSE) and destination (INCOME) transactions
        Transaction sourceTransaction =
                linkedTransactions.stream()
                        .filter(t -> t.getType() == TransactionType.EXPENSE)
                        .findFirst()
                        .orElseThrow(
                                () ->
                                        new InvalidTransactionException(
                                                "Source transaction (EXPENSE) not found in transfer"));

        Transaction destTransaction =
                linkedTransactions.stream()
                        .filter(t -> t.getType() == TransactionType.INCOME)
                        .findFirst()
                        .orElseThrow(
                                () ->
                                        new InvalidTransactionException(
                                                "Destination transaction (INCOME) not found in transfer"));

        TransactionRequest conversion =
                TransactionRequest.builder()
                        .amount(request.getAmount())
                        .currency(request.getCurrency())
                        .originalAmount(request.getOriginalAmount())
                        .originalCurrency(request.getOriginalCurrency())
                        .conversionRate(request.getConversionRate())
                        .build();
        validateConversionDetails(conversion);
        boolean sameTerms = sameTransferTerms(sourceTransaction, destTransaction, request);
        boolean unchangedBooking =
                sameTerms
                        && java.util.Objects.equals(sourceTransaction.getDate(), request.getDate());
        boolean correctReceiptDate =
                sameTerms
                        && !unchangedBooking
                        && request.getDate() != null
                        && destTransaction.getInvestmentQuantity() != null
                        && sourceTransaction.getInvestmentQuantity() == null
                        && request.getInvestment() == null;
        if (correctReceiptDate || (!request.isInvestmentPresent() && unchangedBooking)) {
            if (correctReceiptDate)
                moveReceiptDate(sourceTransaction, destTransaction, request.getDate());
            updateTransferMetadata(sourceTransaction, userId, request);
            updateTransferMetadata(destTransaction, userId, request);
            transactionRepository.save(sourceTransaction);
            transactionRepository.save(destTransaction);
            if (correctReceiptDate) recalculateInvestment(null, destTransaction);
            return toResponseWithDecryption(sourceTransaction);
        }
        if (destTransaction.getInvestmentQuantity() != null && !unchangedBooking) {
            throw InvalidTransactionException.investment(
                    "destination",
                    "This transfer also receives investment units. Its destination movement must remain unchanged.");
        }
        BigDecimal previousSourceAmount = sourceTransaction.getAmount();
        Transaction previousInvestment = InvestmentMovementService.snapshot(sourceTransaction);
        BigDecimal previousDestAmount = destTransaction.getAmount();
        String previousSourceCurrency = sourceTransaction.getCurrency();
        String previousDestCurrency = destTransaction.getCurrency();

        // Store old values for balance reversal
        Long oldSourceAccountId = sourceTransaction.getAccountId();
        Long oldDestAccountId = destTransaction.getAccountId();
        BigDecimal oldAmount = sourceTransaction.getBalanceAmount();
        LocalDate oldTransferDate = sourceTransaction.getDate();

        // Validate the update request
        validateTransferUpdateRequest(userId, request);

        // Reverse old balance changes
        // Source account: add back the old amount (reverse the subtraction)
        Account oldSourceAccount =
                accountRepository
                        .findByIdAndUserId(oldSourceAccountId, userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                oldSourceAccountId, userId));
        oldSourceAccount.setBalance(oldSourceAccount.getBalance().add(oldAmount));
        accountRepository.save(oldSourceAccount);

        // Destination account: subtract the old amount (reverse the addition)
        Account oldDestAccount =
                accountRepository
                        .findByIdAndUserId(oldDestAccountId, userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                oldDestAccountId, userId));
        oldDestAccount.setBalance(
                oldDestAccount.getBalance().subtract(destTransaction.getBalanceAmount()));
        accountRepository.save(oldDestAccount);

        // Update source transaction (EXPENSE)
        sourceTransaction.setAccountId(request.getFromAccountId());
        sourceTransaction.setToAccountId(request.getToAccountId());
        sourceTransaction.setAmount(request.getAmount());
        sourceTransaction.setCurrency(request.getCurrency());
        sourceTransaction.setDate(request.getDate());
        if (!unchangedBooking) {
            applyConversionFields(sourceTransaction, conversion);
        }
        updateTransferMetadata(sourceTransaction, userId, request);
        resolveAndLinkCurrency(sourceTransaction);

        // Handle multi-currency transfer
        Account newSourceAccount =
                accountRepository
                        .findByIdAndUserId(request.getFromAccountId(), userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                request.getFromAccountId(), userId));
        Account newDestAccount =
                accountRepository
                        .findByIdAndUserId(request.getToAccountId(), userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                request.getToAccountId(), userId));

        String sourceCurrency = defaultCurrencyProvider.resolve(newSourceAccount.getCurrency());
        String destCurrency = defaultCurrencyProvider.resolve(newDestAccount.getCurrency());
        BigDecimal destAmount = request.getAmount();

        if (!unchangedBooking && !sourceCurrency.equalsIgnoreCase(destCurrency)) {
            boolean sameRateContext =
                    request.getDate().equals(oldTransferDate)
                            && sourceCurrency.equalsIgnoreCase(previousSourceCurrency)
                            && destCurrency.equalsIgnoreCase(previousDestCurrency)
                            && previousSourceAmount.signum() > 0;
            destAmount =
                    destCurrency.equalsIgnoreCase(request.getOriginalCurrency())
                            ? request.getOriginalAmount()
                            : sameRateContext
                                    ? request.getAmount()
                                            .multiply(previousDestAmount)
                                            .divide(
                                                    previousSourceAmount,
                                                    18,
                                                    RoundingMode.HALF_EVEN)
                                    : exchangeRateService.convert(
                                            request.getAmount(),
                                            sourceCurrency,
                                            destCurrency,
                                            request.getDate());
        }

        // Update destination transaction (INCOME)
        destTransaction.setAccountId(
                request.getToAccountId()); // Destination account becomes primary
        destTransaction.setToAccountId(request.getFromAccountId()); // Source becomes "toAccount"
        // A form may resubmit an unchanged investment instruction during a metadata edit.
        // Preserve the receiving leg's independent booked value and original currency.
        if (!unchangedBooking) {
            destTransaction.setAmount(destAmount);
            destTransaction.setCurrency(destCurrency);
            retainTransferSourceAmount(destTransaction, sourceTransaction);
        }
        destTransaction.setDate(request.getDate());
        updateTransferMetadata(destTransaction, userId, request);
        resolveAndLinkCurrency(destTransaction);

        // Save both updated transactions
        if (request.isInvestmentPresent() || previousInvestment.getInvestmentQuantity() != null) {
            investmentMovementService.apply(
                    sourceTransaction,
                    request.getInvestment(),
                    request.isInvestmentPresent(),
                    previousInvestment);
        }
        accountCurrencyService.book(sourceTransaction, userId);
        accountCurrencyService.book(destTransaction, userId);
        Transaction savedSourceTransaction = transactionRepository.save(sourceTransaction);
        Transaction savedDestTransaction = transactionRepository.save(destTransaction);

        // Apply new balance changes
        // New source account: subtract the new amount
        newSourceAccount.setBalance(
                newSourceAccount.getBalance().subtract(sourceTransaction.getBalanceAmount()));
        includeTransactionDate(newSourceAccount, request.getDate());
        accountRepository.save(newSourceAccount);

        // New destination account: add the new amount
        newDestAccount.setBalance(
                newDestAccount.getBalance().add(destTransaction.getBalanceAmount()));
        includeTransactionDate(newDestAccount, request.getDate());
        accountRepository.save(newDestAccount);
        recalculateInvestment(previousInvestment, savedSourceTransaction);

        log.info(
                "Transfer updated successfully: transferId={}, userId={}, sourceId={}, destId={}, amount={}",
                transferId,
                userId,
                savedSourceTransaction.getId(),
                savedDestTransaction.getId(),
                request.getAmount());

        // Invalidate snapshots for the wider of old/new transfer dates
        LocalDate newTransferDate = request.getDate();
        invalidateSnapshotsFor(
                userId,
                oldTransferDate != null && oldTransferDate.isBefore(newTransferDate)
                        ? oldTransferDate
                        : newTransferDate);

        // Return the source transaction response
        return toResponseWithDecryption(savedSourceTransaction);
    }

    private void applyInvestment(
            Transaction transaction, TransactionRequest request, Transaction previous) {
        boolean linked =
                request.getInvestment() != null
                        || (!request.isInvestmentPresent()
                                && previous != null
                                && previous.getInvestmentQuantity() != null);
        if (linked && request.getSplits() != null && !request.getSplits().isEmpty()) {
            throw InvalidTransactionException.investment(
                    "splits",
                    "Investment movements cannot be split; record separate movements instead");
        }
        if (request.getInvestment() != null
                && request.getAssetId() != null
                && !request.getAssetId().equals(request.getInvestment().getAssetId())) {
            throw InvalidTransactionException.investment(
                    "conflict", "Choose a single asset for this movement");
        }
        if (request.isInvestmentPresent()
                || (previous != null && previous.getInvestmentQuantity() != null)) {
            investmentMovementService.apply(
                    transaction, request.getInvestment(), request.isInvestmentPresent(), previous);
            if (request.isInvestmentPresent() && request.getInvestment() == null) {
                transaction.setAssetId(request.getAssetId());
            }
            if (previous != null
                    && previous.getInvestmentQuantity() != null
                    && (transaction.getInvestmentQuantity() == null
                            || transaction.getInvestmentQuantity().signum() >= 0
                            || !transaction.isInvestmentCash())) {
                transaction.setSaleFees(null);
            }
        }
    }

    private void recalculateInvestment(Transaction previous, Transaction current) {
        if (current.getInvestmentQuantity() != null
                || (previous != null && previous.getInvestmentQuantity() != null)) {
            investmentMovementService.recalculate(previous, current);
        }
    }

    /** Move the two postings without converting the original unit receipt into a cash credit. */
    private void moveReceiptDate(Transaction source, Transaction destination, LocalDate date) {
        Long userId = source.getUserId();
        LocalDate earliest = date;
        for (Transaction leg : List.of(source, destination)) {
            Long accountId = leg.getAccountId();
            Account account =
                    accountRepository
                            .findByIdAndUserId(accountId, userId)
                            .orElseThrow(
                                    () -> AccountNotFoundException.byIdAndUser(accountId, userId));
            includeTransactionDate(account, date);
            if (leg.getDate().isBefore(earliest)) earliest = leg.getDate();
            leg.setDate(date);
        }
        invalidateSnapshotsFor(userId, earliest);
    }

    private boolean sameTransferTerms(
            Transaction source, Transaction destination, TransferUpdateRequest request) {
        return java.util.Objects.equals(source.getAccountId(), request.getFromAccountId())
                && java.util.Objects.equals(destination.getAccountId(), request.getToAccountId())
                && request.getAmount() != null
                && source.getAmount().compareTo(request.getAmount()) == 0
                && source.getCurrency().equalsIgnoreCase(request.getCurrency())
                && (request.getOriginalAmount() == null
                        || (source.getOriginalAmount() != null
                                && source.getOriginalAmount().compareTo(request.getOriginalAmount())
                                        == 0
                                && request.getOriginalCurrency()
                                        .equalsIgnoreCase(source.getOriginalCurrency())
                                && source.getConversionRate() != null
                                && source.getConversionRate().compareTo(request.getConversionRate())
                                        == 0));
    }

    private void updateTransferMetadata(
            Transaction transaction, Long userId, TransferUpdateRequest request) {
        transaction.setPayee(request.getPayee());
        if (request.isPaymentMethodPresent())
            transaction.setPaymentMethod(request.getPaymentMethod());
        transaction.setTags(request.getTags());
        transaction.setIsReconciled(request.getIsReconciled());
        resolveAndLinkPayee(transaction, userId);
        encryptTransferSensitiveFields(transaction, request);
    }

    /** Retains the source instruction on the receiving leg, including native-currency inputs. */
    private void retainTransferSourceAmount(Transaction destination, Transaction source) {
        BigDecimal original = source.getOriginalAmount();
        String currency = source.getOriginalCurrency();
        if (original == null
                || currency == null
                || (currency.equalsIgnoreCase(destination.getCurrency())
                        && original.compareTo(destination.getAmount()) != 0)) {
            original = source.getAmount();
            currency = source.getCurrency();
        }
        if (currency.equalsIgnoreCase(destination.getCurrency())
                && source.getOriginalAmount() == null) {
            destination.setOriginalAmount(null);
            destination.setOriginalCurrency(null);
            destination.setConversionRate(null);
            return;
        }
        destination.setOriginalAmount(original);
        destination.setOriginalCurrency(currency);
        destination.setConversionRate(
                destination.getAmount().divide(original, java.math.MathContext.DECIMAL128));
    }

    /**
     * Validates a transfer update request.
     *
     * @param userId the user ID
     * @param request the transfer update request
     * @throws InvalidTransactionException if validation fails
     * @throws AccountNotFoundException if account doesn't exist or doesn't belong to user
     */
    private void validateTransferUpdateRequest(Long userId, TransferUpdateRequest request) {
        // Source and destination must be different
        if (request.getFromAccountId().equals(request.getToAccountId())) {
            throw InvalidTransactionException.sameTransferAccounts(request.getFromAccountId());
        }

        // Validate source account ownership
        Account sourceAccount =
                accountRepository
                        .findByIdAndUserId(request.getFromAccountId(), userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                request.getFromAccountId(), userId));

        // Validate destination account ownership
        accountRepository
                .findByIdAndUserId(request.getToAccountId(), userId)
                .orElseThrow(
                        () ->
                                AccountNotFoundException.byIdAndUser(
                                        request.getToAccountId(), userId));

        // Validate currency matches source account currency
        if (sourceAccount.getCurrency() != null && !sourceAccount.getCurrency().isBlank()) {
            if (!sourceAccount.getCurrency().equalsIgnoreCase(request.getCurrency())) {
                throw InvalidTransactionException.currencyMismatch(
                        sourceAccount.getCurrency(), request.getCurrency());
            }
        }

        // Validate amount
        if (request.getAmount() == null || request.getAmount().compareTo(BigDecimal.ZERO) <= 0) {
            throw InvalidTransactionException.invalidAmount(String.valueOf(request.getAmount()));
        }
    }

    /**
     * Helper method to encrypt sensitive fields for transfer updates.
     *
     * @param transaction the transaction entity to update
     * @param request the transfer update request with plaintext values
     * @param encryptionKey the encryption key
     */
    private void encryptTransferSensitiveFields(
            Transaction transaction, TransferUpdateRequest request) {
        // JPA converter handles encryption — just set plain text
        if (request.getDescription() != null) {
            if (!request.getDescription().isBlank()) {
                transaction.setDescription(request.getDescription());
            } else {
                // Explicit empty -> clear the field
                transaction.setDescription(null);
            }
        }

        if (request.getNotes() != null) {
            if (!request.getNotes().isBlank()) {
                transaction.setNotes(request.getNotes());
            } else {
                // Explicit empty -> clear the field
                transaction.setNotes(null);
            }
        }
    }

    /** Applies only the explicitly supplied metadata; preserves financial state. */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {"dashboardSummary", "accountSummaries", "netWorthSummary"},
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        allEntries = true),
                @CacheEvict(value = "borrowingCapacity", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public TransactionResponse updateMetadata(
            Long transactionId, Long userId, MetadataUpdateRequest.Transaction patch) {
        Transaction transaction =
                transactionRepository
                        .findByIdAndUserId(transactionId, userId)
                        .filter(value -> !Boolean.TRUE.equals(value.getIsDeleted()))
                        .orElseThrow(
                                () ->
                                        TransactionNotFoundException.byIdAndUser(
                                                transactionId, userId));
        if (patch.isCategoryIdPresent()) {
            validateMetadataCategory(transaction, userId, patch.getCategoryId());
        }
        TransactionResponse before = toResponseWithDecryption(transaction);
        if (patch.isCategoryIdPresent()) transaction.setCategoryId(patch.getCategoryId());
        if (patch.getPayee() != null) {
            transaction.setPayee(patch.getPayee().isBlank() ? null : patch.getPayee().trim());
            resolveAndLinkPayee(transaction, userId);
        }
        if (patch.getTags() != null) transaction.setTags(patch.getTags());
        if (patch.getIsReconciled() != null) transaction.setIsReconciled(patch.getIsReconciled());
        if (patch.isPaymentMethodPresent()) transaction.setPaymentMethod(patch.getPaymentMethod());
        encryptSensitiveFields(
                transaction,
                TransactionRequest.builder()
                        .description(patch.getDescription())
                        .notes(patch.getNotes())
                        .build());
        transactionRepository.save(transaction);
        syncTransactionFts(transaction, transaction.getDescription(), transaction.getNotes());
        if (patch.isCategoryIdPresent())
            budgetAlertService.checkBudgetAlertsAfterTransaction(userId);
        operationHistoryService.record(
                userId,
                EntityType.TRANSACTION,
                transactionId,
                transaction.getDescription(),
                OperationType.UPDATE,
                before,
                null);
        return toResponseWithDecryption(transaction);
    }

    private void validateMetadataCategory(Transaction transaction, Long userId, Long categoryId) {
        if (transaction.getTransferId() != null
                || transaction.getType() == TransactionType.TRANSFER) {
            throw InvalidTransactionException.metadataCategoryRequiresIndividualEdit();
        }
        if (!transactionSplitService.getSplitsForTransaction(transaction.getId()).isEmpty()) {
            throw InvalidTransactionException.metadataCategoryRequiresIndividualEdit();
        }
        if (categoryId != null) {
            categoryRepository
                    .findByIdAndUserId(categoryId, userId)
                    .orElseThrow(() -> CategoryNotFoundException.byIdAndUser(categoryId, userId));
        }
    }

    /**
     * Updates an existing transaction.
     *
     * <p>Only the transaction owner can update the transaction. Sensitive fields are re-encrypted
     * if they have changed.
     *
     * <p>Requirement REQ-2.4.1.2: Update existing transaction
     *
     * <p>Requirement REQ-3.2: Authorization check - verify transaction ownership
     *
     * @param transactionId the ID of the transaction to update
     * @param userId the ID of the user updating the transaction (for authorization)
     * @param request the transaction update request
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the updated transaction with decrypted data
     * @throws TransactionNotFoundException if transaction not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     * @throws InvalidTransactionException if validation fails
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {"dashboardSummary", "accountSummaries", "netWorthSummary"},
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        allEntries = true),
                @CacheEvict(value = "borrowingCapacity", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public TransactionResponse updateTransaction(
            Long transactionId, Long userId, TransactionRequest request) {
        log.debug("Updating transaction {}: userId={}", transactionId, userId);

        if (transactionId == null) {
            throw new IllegalArgumentException("Transaction ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Transaction request cannot be null");
        }
        // Fetch transaction and verify ownership (Requirement 3.2: Authorization)
        Transaction transaction =
                transactionRepository
                        .findByIdAndUserId(transactionId, userId)
                        .orElseThrow(
                                () ->
                                        TransactionNotFoundException.byIdAndUser(
                                                transactionId, userId));

        // Capture snapshot before update for history
        TransactionResponse beforeSnapshot = toResponseWithDecryption(transaction);
        if (beforeSnapshot.getSplitParentId() != null) {
            throw InvalidTransactionException.splitPosting();
        }
        updateSaleOwnership(transaction, request);

        // Prevent updating transfer transactions (they must be deleted and recreated)
        if (transaction.getTransferId() != null || request.getType() == TransactionType.TRANSFER) {
            throw new InvalidTransactionException(
                    "Cannot update transfer transactions individually. "
                            + "Please delete and recreate the transfer.");
        }

        // Store old values for balance adjustment
        Transaction previousInvestment = InvestmentMovementService.snapshot(transaction);
        BigDecimal oldAmount = transaction.getBalanceAmount();
        TransactionType oldType = transaction.getType();
        Long oldAccountId = transaction.getAccountId();
        LocalDate oldDate = transaction.getDate();

        // Capture old linked-instrument legs before the mapper overwrites them (Task 3). The
        // snapshot also carries the OLD conversion fields so the FX reverse legs derive from the
        // pre-update values (Task 9).
        Long oldLiabilityId = transaction.getLiabilityId();
        Long oldRealEstateId = transaction.getRealEstateId();
        Long oldAssetId = transaction.getAssetId();
        Long oldTrancheId = transaction.getTrancheId();
        ReversibleMovement oldMovement = snapshotOf(transaction);

        // Validate the transaction request
        if (oldLiabilityId != null) {
            Liability oldLoan =
                    liabilityRepository.findByIdAndUserId(oldLiabilityId, userId).orElseThrow();
            if (LoanPostingPolicy.isHistorical(oldLoan, oldDate, transaction.getCreatedAt()))
                LoanPostingPolicy.validateLink(oldLoan, request, transaction);
        }
        validateTransactionRequest(userId, request, transaction);

        // REQ-SPL-1.5 / REQ-SPL-2.2: Validate and prepare splits if provided
        transactionSplitService.validateSplits(
                request.getAmount(), request.getType(), request.getSplits());

        // Update fields from request (only non-null fields will be copied)
        transactionMapper.updateEntityFromRequest(request, transaction);
        transaction.setCategoryId(request.getCategoryId());
        transaction.setLiabilityId(request.getLiabilityId());
        transaction.setTrancheId(request.getTrancheId());
        transaction.setRealEstateId(request.getRealEstateId());
        transaction.setAssetId(
                transaction.getInvestmentQuantity() == null ? request.getAssetId() : oldAssetId);
        transaction.setMovementType(request.getMovementType());
        transaction.setPrincipalAmount(null);
        setValuationChange(transaction, request, oldMovement);

        // Resolve or create Payee entity and link
        resolveAndLinkPayee(transaction, userId);

        // Link Currency entity
        resolveAndLinkCurrency(transaction);

        applyConversionFields(transaction, request);
        applyInvestment(transaction, request, previousInvestment);
        accountCurrencyService.book(transaction, userId);

        // Re-encrypt sensitive fields (always re-encrypt the provided plaintext values)
        encryptSensitiveFields(transaction, request);

        // Save changes
        Transaction updatedTransaction = transactionRepository.save(transaction);

        // Update FTS index with new plaintext values
        indexTransactionInFts(
                updatedTransaction.getId(),
                userId,
                request.getDescription(),
                request.getNotes(),
                updatedTransaction.getTags(),
                updatedTransaction.getPayee());

        // Replace splits: always call saveSplits (it handles null/empty as clear)
        // REQ-SPL-2.2: PUT replaces all existing splits with the new list
        replaceSplits(updatedTransaction, request.getSplits(), true);

        // Adjust account balance based on changes (Requirement 2.2.5: Account balance
        // calculation)
        // If account changed, reverse old balance and apply new balance
        if (!oldAccountId.equals(request.getAccountId())) {
            // Reverse old account balance
            Account oldAccount =
                    accountRepository
                            .findByIdAndUserId(oldAccountId, userId)
                            .orElseThrow(
                                    () ->
                                            AccountNotFoundException.byIdAndUser(
                                                    oldAccountId, userId));
            if (oldType == TransactionType.INCOME) {
                oldAccount.setBalance(oldAccount.getBalance().subtract(oldAmount));
            } else if (oldType == TransactionType.EXPENSE) {
                oldAccount.setBalance(oldAccount.getBalance().add(oldAmount));
            }
            accountRepository.save(oldAccount);

            // Apply new account balance
            Account newAccount =
                    accountRepository
                            .findByIdAndUserId(request.getAccountId(), userId)
                            .orElseThrow(
                                    () ->
                                            AccountNotFoundException.byIdAndUser(
                                                    request.getAccountId(), userId));
            if (request.getType() == TransactionType.INCOME) {
                newAccount.setBalance(newAccount.getBalance().add(transaction.getBalanceAmount()));
            } else if (request.getType() == TransactionType.EXPENSE) {
                newAccount.setBalance(
                        newAccount.getBalance().subtract(transaction.getBalanceAmount()));
            }
            includeTransactionDate(newAccount, request.getDate());
            accountRepository.save(newAccount);
        } else {
            // Same account, but amount or type may have changed
            Account account =
                    accountRepository
                            .findByIdAndUserId(request.getAccountId(), userId)
                            .orElseThrow(
                                    () ->
                                            AccountNotFoundException.byIdAndUser(
                                                    request.getAccountId(), userId));

            // Reverse old transaction effect
            if (oldType == TransactionType.INCOME) {
                account.setBalance(account.getBalance().subtract(oldAmount));
            } else if (oldType == TransactionType.EXPENSE) {
                account.setBalance(account.getBalance().add(oldAmount));
            }

            // Apply new transaction effect
            if (request.getType() == TransactionType.INCOME) {
                account.setBalance(account.getBalance().add(transaction.getBalanceAmount()));
            } else if (request.getType() == TransactionType.EXPENSE) {
                account.setBalance(account.getBalance().subtract(transaction.getBalanceAmount()));
            }

            includeTransactionDate(account, request.getDate());
            accountRepository.save(account);
        }

        // Reverse old linked liability / property legs, then apply the new ones (Task 3). The
        // reverse leg skips the tranche reconciler: the NEW row/splits are already persisted, so a
        // reconcile here would re-derive from the new state and WARN about the not-yet-applied new
        // leg — the single reconcile inside applyLinkedMovements lands on the final state (Task 7
        // deferred minor).
        reverseLinkedMovements(
                userId,
                oldLiabilityId,
                oldRealEstateId,
                oldAssetId,
                oldTrancheId,
                oldMovement,
                false);
        applyLinkedMovements(userId, transaction, request);
        recalculateInvestment(previousInvestment, updatedTransaction);

        log.info(
                "Transaction updated successfully: id={}, userId={}, balance adjusted",
                transactionId,
                userId);

        // Invalidate snapshots affected by either the old or new transaction date;
        // the later of the two covers the wider set of affected monthly snapshots.
        LocalDate newDate =
                updatedTransaction.getDate() != null ? updatedTransaction.getDate() : oldDate;
        invalidateSnapshotsFor(
                userId, oldDate != null && oldDate.isBefore(newDate) ? oldDate : newDate);

        // Amount, date, category and split edits can all cross an active budget threshold.
        budgetAlertService.checkBudgetAlertsAfterTransaction(userId);

        // Decrypt and return response with denormalized data
        TransactionResponse updateTxResponse = toResponseWithDecryption(updatedTransaction);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.TRANSACTION,
                transactionId,
                updateTxResponse.getDescription(), // available from TransactionResponse
                OperationType.UPDATE,
                beforeSnapshot,
                null);

        return updateTxResponse;
    }

    private void includeTransactionDate(Account account, LocalDate date) {
        if (date != null
                && (account.getOpeningDate() == null || date.isBefore(account.getOpeningDate()))) {
            account.setOpeningDate(date);
        }
    }

    /**
     * Soft-deletes a transaction by setting isDeleted = true.
     *
     * <p>Soft deletion preserves historical data while removing the transaction from active views.
     * Only the transaction owner can delete the transaction.
     *
     * <p>Requirement REQ-2.4.1.3: Soft delete transactions
     *
     * <p>Requirement REQ-3.2: Authorization check - verify transaction ownership
     *
     * @param transactionId the ID of the transaction to delete
     * @param userId the ID of the user deleting the transaction (for authorization)
     * @throws TransactionNotFoundException if transaction not found or doesn't belong to user
     * @throws IllegalArgumentException if transactionId or userId is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {"dashboardSummary", "accountSummaries", "netWorthSummary"},
                        key = "#userId"),
                @CacheEvict(
                        value = {
                            "cashFlow",
                            "spendingByCategory",
                            "cashflowSankey",
                            "portfolioPerformance",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        allEntries = true),
                @CacheEvict(value = "borrowingCapacity", allEntries = true)
            })
    @Transactional
    @ReversibleOperation(
            entity = EntityType.TRANSACTION,
            operation = OperationType.DELETE,
            userArgument = 1,
            idArgument = 0)
    public void deleteTransaction(Long transactionId, Long userId) {
        log.debug("Soft-deleting transaction {}: userId={}", transactionId, userId);

        if (transactionId == null) {
            throw new IllegalArgumentException("Transaction ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Fetch transaction and verify ownership (Requirement 3.2: Authorization)
        Transaction transaction =
                transactionRepository
                        .findByIdAndUserId(transactionId, userId)
                        .orElseThrow(
                                () ->
                                        TransactionNotFoundException.byIdAndUser(
                                                transactionId, userId));

        if (transaction.getTransferId() != null
                && transactionSplitService.owningSplit(transactionId, userId).isPresent()) {
            throw InvalidTransactionException.splitPosting();
        }
        TransactionResponse snapshot =
                org.openfinance.security.EncryptionContext.getKey() == null
                        ? null
                        : toResponseWithDecryption(transaction);
        String label = snapshot == null ? null : snapshot.getDescription();

        // Handle transfer transactions (delete both sides and reverse both balances)
        if (transaction.getTransferId() != null) {
            // Find both transactions in the transfer
            List<Transaction> linkedTransactions =
                    transactionRepository.findByTransferId(transaction.getTransferId());

            for (Transaction t : linkedTransactions) {
                // Soft delete the transaction
                t.setIsDeleted(true);
                transactionRepository.save(t);

                // Remove from FTS index
                removeTransactionFromFts(t.getId());

                // Reverse balance changes for each transaction
                Account account =
                        accountRepository
                                .findByIdAndUserId(t.getAccountId(), userId)
                                .orElseThrow(
                                        () ->
                                                AccountNotFoundException.byIdAndUser(
                                                        t.getAccountId(), userId));

                if (t.getType() == TransactionType.INCOME) {
                    // INCOME deletion: subtract from balance (reverse the addition)
                    account.setBalance(account.getBalance().subtract(t.getBalanceAmount()));
                } else if (t.getType() == TransactionType.EXPENSE) {
                    // EXPENSE deletion: add to balance (reverse the subtraction)
                    account.setBalance(account.getBalance().add(t.getBalanceAmount()));
                }
                accountRepository.save(account);
            }

            linkedTransactions.stream()
                    .filter(t -> t.getInvestmentQuantity() != null)
                    .forEach(t -> investmentImportService.recalculate(t.getAssetId(), userId));
            log.info(
                    "Transfer soft-deleted: transferId={}, deleted {} transactions, balances reversed",
                    transaction.getTransferId(),
                    linkedTransactions.size());
        } else {
            // Single transaction delete (non-transfer)
            if (transactionSplitService.hasTransfers(transactionId)) {
                for (Transaction other : splitTransferService.delete(transaction)) {
                    removeTransactionFromFts(other.getId());
                }
            }
            reverseSaleOwnership(transaction);
            // Soft delete
            transaction.setIsDeleted(true);
            transactionRepository.save(transaction);
            if (transaction.getInvestmentQuantity() != null) {
                investmentImportService.recalculate(transaction.getAssetId(), userId);
            }

            // Remove from FTS index
            removeTransactionFromFts(transaction.getId());

            // Reverse balance change
            Account account =
                    accountRepository
                            .findByIdAndUserId(transaction.getAccountId(), userId)
                            .orElseThrow(
                                    () ->
                                            AccountNotFoundException.byIdAndUser(
                                                    transaction.getAccountId(), userId));

            if (transaction.getType() == TransactionType.INCOME) {
                // INCOME deletion: subtract from balance
                account.setBalance(account.getBalance().subtract(transaction.getBalanceAmount()));
            } else if (transaction.getType() == TransactionType.EXPENSE) {
                // EXPENSE deletion: add to balance
                account.setBalance(account.getBalance().add(transaction.getBalanceAmount()));
            }
            accountRepository.save(account);

            // Reverse linked liability / property movements (Task 3). The soft-deleted row no
            // longer contributes to the re-derived invariant, so the reverse leg reconciles.
            reverseLinkedMovements(
                    userId,
                    transaction.getLiabilityId(),
                    transaction.getRealEstateId(),
                    transaction.getAssetId(),
                    transaction.getTrancheId(),
                    snapshotOf(transaction),
                    true);

            log.info(
                    "Transaction soft-deleted successfully: id={}, userId={}, balance reversed",
                    transactionId,
                    userId);
        }

        // Invalidate net worth snapshots whose historical balance used this transaction
        invalidateSnapshotsFor(userId, transaction.getDate());

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.TRANSACTION,
                transactionId,
                label,
                OperationType.DELETE,
                snapshot,
                null);
    }

    /**
     * Retrieves a single transaction by ID.
     *
     * <p>Only the transaction owner can retrieve the transaction. Sensitive fields are decrypted.
     *
     * <p>Requirement REQ-2.4.1.1: Retrieve transaction details
     *
     * <p>Requirement REQ-3.2: Authorization check - verify transaction ownership
     *
     * @param transactionId the ID of the transaction to retrieve
     * @param userId the ID of the user retrieving the transaction (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return the transaction with decrypted data and denormalized fields
     * @throws TransactionNotFoundException if transaction not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public TransactionResponse getTransactionById(Long transactionId, Long userId) {
        log.debug("Retrieving transaction {}: userId={}", transactionId, userId);

        if (transactionId == null) {
            throw new IllegalArgumentException("Transaction ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Fetch transaction and verify ownership (Requirement 3.2: Authorization)
        Transaction transaction =
                transactionRepository
                        .findByIdAndUserId(transactionId, userId)
                        .orElseThrow(
                                () ->
                                        TransactionNotFoundException.byIdAndUser(
                                                transactionId, userId));

        // Decrypt and return response with denormalized data
        return toResponseWithDecryption(transaction);
    }

    /** Loads the original source leg so either side can open the same transfer editor. */
    @Transactional(readOnly = true)
    public TransactionResponse getTransferSource(String transferId, Long userId) {
        List<Transaction> pair = transactionRepository.findByTransferId(transferId);
        if (pair.size() == 1 && userId.equals(pair.getFirst().getUserId())) {
            return transactionSplitService
                    .owningSplit(pair.getFirst().getId(), userId)
                    .map(line -> toResponseWithDecryption(line.getTransaction()))
                    .orElseThrow(
                            () ->
                                    new TransactionNotFoundException(
                                            "Transfer not found or access denied"));
        }
        if (pair.size() != 2
                || pair.stream()
                        .anyMatch(
                                tx ->
                                        !userId.equals(tx.getUserId())
                                                || Boolean.TRUE.equals(tx.getIsDeleted()))) {
            throw new TransactionNotFoundException("Transfer not found or access denied");
        }
        Transaction source =
                pair.stream()
                        .filter(tx -> tx.getType() == TransactionType.EXPENSE)
                        .findFirst()
                        .orElseThrow(
                                () ->
                                        new TransactionNotFoundException(
                                                "Transfer source not found"));
        return toResponseWithDecryption(source);
    }

    /**
     * Retrieves all active transactions for a specific account.
     *
     * <p>Returns only non-deleted transactions where the account is either the source (accountId)
     * or destination (toAccountId) for transfers.
     *
     * <p>Requirement REQ-2.4.1.1: List transactions by account
     *
     * @param userId the ID of the user (for authorization)
     * @param accountId the ID of the account
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of transactions for the account with decrypted data (may be empty)
     * @throws IllegalArgumentException if userId, accountId, or encryptionKey is null
     * @throws AccountNotFoundException if account doesn't exist or doesn't belong to user
     */
    @Transactional(readOnly = true)
    public List<TransactionResponse> getTransactionsByAccount(Long userId, Long accountId) {
        log.debug("Retrieving transactions for account {}: userId={}", accountId, userId);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        // Verify account ownership
        accountRepository
                .findByIdAndUserId(accountId, userId)
                .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));

        // Fetch transactions for the account
        List<Transaction> transactions =
                transactionRepository.findByUserIdAndAccountId(userId, accountId);

        log.debug("Found {} transactions for account {}", transactions.size(), accountId);

        // Decrypt and map to responses
        return toResponsesWithDecryption(transactions, userId);
    }

    /**
     * Retrieves all active transactions within a date range for a user.
     *
     * <p>Useful for generating reports and analyzing spending over specific periods. Returns only
     * non-deleted transactions.
     *
     * <p>Requirement REQ-2.4.1.1: List transactions by date range
     *
     * @param userId the ID of the user
     * @param startDate the start date (inclusive)
     * @param endDate the end date (inclusive)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of transactions in date range with decrypted data (may be empty)
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public List<TransactionResponse> getTransactionsByDateRange(
            Long userId, LocalDate startDate, LocalDate endDate) {
        log.debug(
                "Retrieving transactions for user {} between {} and {}",
                userId,
                startDate,
                endDate);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (startDate == null) {
            throw new IllegalArgumentException("Start date cannot be null");
        }
        if (endDate == null) {
            throw new IllegalArgumentException("End date cannot be null");
        }
        // Fetch transactions in date range
        List<Transaction> transactions =
                transactionRepository.findByUserIdAndDateBetween(userId, startDate, endDate);

        log.debug("Found {} transactions for user {} in date range", transactions.size(), userId);

        // Decrypt and map to responses
        return toResponsesWithDecryption(transactions, userId);
    }

    /**
     * Searches transactions using advanced criteria with pagination support.
     *
     * <p>This method provides flexible search capabilities using dynamic JPA Specifications.
     * Multiple search criteria can be combined (AND logic). If no criteria is provided, returns all
     * user transactions.
     *
     * <p><strong>Supported Search Filters:</strong>
     *
     * <ul>
     *   <li><strong>keyword</strong> - Search in description, notes, payee (case-insensitive,
     *       partial match)
     *   <li><strong>accountId</strong> - Filter by specific account
     *   <li><strong>categoryId</strong> - Filter by specific category
     *   <li><strong>type</strong> - Filter by transaction type (INCOME, EXPENSE, TRANSFER)
     *   <li><strong>dateFrom, dateTo</strong> - Filter by date range (inclusive)
     *   <li><strong>amountMin, amountMax</strong> - Filter by amount range
     *   <li><strong>tags</strong> - Search transactions containing specific tags
     *   <li><strong>isReconciled</strong> - Filter by reconciliation status
     * </ul>
     *
     * <p><strong>Note on Keyword Search:</strong> The keyword search operates on encrypted
     * description/notes/payee fields. For exact matches, it works fine. For partial matches on
     * encrypted data, results may be limited. Consider decrypting all transactions client-side for
     * better full-text search in production applications.
     *
     * <p>Requirement REQ-2.3.5: Advanced transaction search with multiple filters
     *
     * @param userId the ID of the user searching transactions
     * @param criteria the search criteria (all fields optional)
     * @param pageable pagination and sorting parameters (page number, size, sort)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return page of transactions matching criteria with decrypted data
     * @throws IllegalArgumentException if userId, criteria, pageable, or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public org.springframework.data.domain.Page<TransactionResponse> searchTransactions(
            Long userId,
            org.openfinance.dto.TransactionSearchCriteria criteria,
            org.springframework.data.domain.Pageable pageable) {

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (criteria == null) {
            throw new IllegalArgumentException("Search criteria cannot be null");
        }
        if (pageable == null) {
            throw new IllegalArgumentException("Pageable cannot be null");
        }
        log.debug(
                "Searching transactions for user {}: keyword={}, accountId={}, type={}, dateFrom={}, dateTo={}",
                userId,
                criteria.getKeyword(),
                criteria.getAccountId(),
                criteria.getType(),
                criteria.getDateFrom(),
                criteria.getDateTo());

        List<Long> matchedTransactionIds = findMatchingTransactionIds(userId, criteria);
        if (matchedTransactionIds != null && matchedTransactionIds.isEmpty()) {
            return org.springframework.data.domain.Page.empty(pageable);
        }

        // Ensure deterministic ordering: add id DESC as a secondary sort key when not
        // already specified. This prevents non-deterministic pagination when multiple
        // transactions share the same primary sort value (e.g. same date).
        if (pageable.getSort().getOrderFor("id") == null) {
            org.springframework.data.domain.Sort baseSort =
                    pageable.getSort().isSorted()
                            ? pageable.getSort()
                            : org.springframework.data.domain.Sort.by(
                                    org.springframework.data.domain.Sort.Direction.DESC, "date");
            // Mirror the date sort direction for the id tiebreaker so the ordering
            // is intuitive: DESC date → DESC id (newest id = most recently created first).
            org.springframework.data.domain.Sort.Order dateOrder = baseSort.getOrderFor("date");
            org.springframework.data.domain.Sort.Direction idDir =
                    (dateOrder != null && dateOrder.isAscending())
                            ? org.springframework.data.domain.Sort.Direction.ASC
                            : org.springframework.data.domain.Sort.Direction.DESC;
            pageable =
                    org.springframework.data.domain.PageRequest.of(
                            pageable.getPageNumber(),
                            pageable.getPageSize(),
                            baseSort.and(org.springframework.data.domain.Sort.by(idDir, "id")));
        }

        // Build dynamic specification
        org.springframework.data.jpa.domain.Specification<Transaction> spec =
                org.openfinance.specification.TransactionSpecification.buildSpecification(
                        userId, criteria, matchedTransactionIds);

        if (pageable.getSort().getOrderFor("amount") != null) {
            List<Transaction> all = transactionRepository.findAll(spec);
            Map<String, List<Transaction>> allTransfers = transferLegs(all, userId);
            List<TransactionResponse> responses =
                    all.stream()
                            .map(
                                    transaction ->
                                            toResponseWithDecryption(
                                                    transaction,
                                                    transaction.getTransferId() == null
                                                            ? List.of()
                                                            : allTransfers.getOrDefault(
                                                                    transaction.getTransferId(),
                                                                    List.of())))
                            .collect(
                                    java.util.stream.Collectors.toCollection(
                                            java.util.ArrayList::new));
            return TransactionSearchOrdering.page(
                    responses, pageable, criteria.getAmountCurrencyMode());
        }

        // Execute paginated query
        org.springframework.data.domain.Page<Transaction> transactionPage =
                transactionRepository.findAll(spec, pageable);

        log.debug(
                "Found {} transactions (page {}/{})",
                transactionPage.getNumberOfElements(),
                transactionPage.getNumber() + 1,
                transactionPage.getTotalPages());

        // Decrypt and map to responses (preserving pagination metadata)
        Map<String, List<Transaction>> transfers =
                transferLegs(transactionPage.getContent(), userId);
        return transactionPage.map(
                transaction ->
                        toResponseWithDecryption(
                                transaction,
                                transaction.getTransferId() == null
                                        ? List.of()
                                        : transfers.getOrDefault(
                                                transaction.getTransferId(), List.of())));
    }

    private List<Long> findMatchingTransactionIds(
            Long userId, org.openfinance.dto.TransactionSearchCriteria criteria) {
        List<Long> matchedTransactionIds = null;
        boolean needsSplitFilter =
                (criteria.getKeyword() != null && !criteria.getKeyword().trim().isEmpty())
                        || criteria.getAmountMin() != null
                        || criteria.getAmountMax() != null
                        || criteria.getAmountExact() != null
                        || TransactionSummaryAmounts.filtersAllocations(criteria);
        boolean needsInMemoryPreFilter =
                needsSplitFilter
                        || Boolean.TRUE.equals(criteria.getNoPayee())
                        || (criteria.getPayee() != null && !criteria.getPayee().isBlank());

        if (needsInMemoryPreFilter) {
            // Encrypted fields (description, notes, payee, tags, amount) cannot be
            // filtered at the SQL level. Fetch all non-deleted user transactions via
            // JPA (which decrypts transparently) and filter in Java.
            List<Transaction> allUserTransactions =
                    transactionRepository.findByUserId(userId).stream()
                            .filter(t -> !Boolean.TRUE.equals(t.getIsDeleted()))
                            .toList();

            java.util.stream.Stream<Transaction> stream = allUserTransactions.stream();
            Map<Long, List<TransactionSplitResponse>> allocations =
                    needsSplitFilter
                            ? transactionSplitService.getSplitsForTransactions(
                                    allUserTransactions.stream().map(Transaction::getId).toList())
                            : Map.of();

            // Include split descriptions and tags alongside the parent's encrypted text.
            if (criteria.getKeyword() != null && !criteria.getKeyword().trim().isEmpty()) {
                Predicate<String> keyword =
                        RegexSearchUtil.matcher(criteria.getKeyword(), criteria.isKeywordRegex());
                stream =
                        stream.filter(
                                t ->
                                        TransactionSearchText.matches(
                                                t,
                                                allocations.getOrDefault(t.getId(), List.of()),
                                                keyword));
            }

            if (TransactionSummaryAmounts.filtersAllocations(criteria)) {
                java.util.Set<Long> categoryIds = matchingCategoryIds(userId, criteria);
                stream =
                        stream.filter(
                                transaction ->
                                        TransactionSummaryAmounts.matches(
                                                transaction,
                                                allocations.getOrDefault(
                                                        transaction.getId(), List.of()),
                                                criteria,
                                                categoryIds));
            }
            if (criteria.getPayee() != null && !criteria.getPayee().isBlank()) {
                String payee = criteria.getPayee().trim();
                Predicate<String> matchesPayee =
                        Boolean.TRUE.equals(criteria.getPayeeExact())
                                ? name -> name != null && name.trim().equalsIgnoreCase(payee)
                                : RegexSearchUtil.matcher(payee, false);
                stream = stream.filter(t -> matchesPayee.test(t.getPayee()));
            }
            if (Boolean.TRUE.equals(criteria.getNoPayee())) {
                stream = stream.filter(t -> t.getPayee() == null || t.getPayee().isBlank());
            }
            stream =
                    stream.filter(
                            TransactionAmountFilter.matching(
                                    allUserTransactions,
                                    allocations,
                                    criteria.getAmountMin(),
                                    criteria.getAmountMax(),
                                    criteria.getAmountExact(),
                                    criteria.getAmountCurrencyMode(),
                                    currencyConversionHelper));

            matchedTransactionIds = stream.map(org.openfinance.entity.Transaction::getId).toList();
        }
        return matchedTransactionIds;
    }

    private java.util.Set<Long> matchingCategoryIds(
            Long userId, org.openfinance.dto.TransactionSearchCriteria criteria) {
        if (criteria.getCategoryId() == null) return java.util.Set.of();
        List<org.openfinance.entity.Category> categories = categoryRepository.findByUserId(userId);
        java.util.Set<Long> ids = new java.util.HashSet<>();
        if (categories.stream().noneMatch(c -> c.getId().equals(criteria.getCategoryId())))
            return ids;
        ids.add(criteria.getCategoryId());
        if (Boolean.TRUE.equals(criteria.getIncludeSubcategories())) {
            boolean changed;
            do {
                changed = false;
                for (org.openfinance.entity.Category category : categories) {
                    if (ids.contains(category.getParentId())) changed |= ids.add(category.getId());
                }
            } while (changed);
        }
        return ids;
    }

    @Transactional(readOnly = true)
    public org.openfinance.dto.TransactionSummaryResponse summarizeTransactions(
            Long userId, org.openfinance.dto.TransactionSearchCriteria criteria) {
        java.util.Objects.requireNonNull(userId, "User ID is required");
        java.util.Objects.requireNonNull(criteria, "Search criteria are required");
        String currency = resolveBaseCurrency(userId);
        List<Long> ids = findMatchingTransactionIds(userId, criteria);
        List<Transaction> matching =
                ids != null && ids.isEmpty()
                        ? List.of()
                        : transactionRepository.findAll(
                                org.openfinance.specification.TransactionSpecification
                                        .buildSpecification(userId, criteria, ids));
        var totals = new TransactionSummaryAmounts.Totals();
        boolean complete = true;
        Map<String, List<Transaction>> transfersById = transferLegs(matching, userId);
        java.util.Set<Long> categoryIds = matchingCategoryIds(userId, criteria);
        Map<Long, List<TransactionSplitResponse>> splits =
                transactionSplitService.getSplitsForTransactions(
                        matching.stream().map(Transaction::getId).toList());
        for (Transaction transaction : matching) {
            TransactionResponse converted = new TransactionResponse();
            populateTransferFields(
                    converted,
                    transaction,
                    transaction.getTransferId() == null
                            ? List.of()
                            : transfersById.getOrDefault(transaction.getTransferId(), List.of()));
            populateConversionFields(converted, transaction);
            if (!currency.equalsIgnoreCase(transaction.getCurrency())
                    && !Boolean.TRUE.equals(converted.getIsConverted())) {
                complete = false;
                continue;
            }
            BigDecimal amount =
                    currency.equalsIgnoreCase(transaction.getCurrency())
                            ? transaction.getAmount()
                            : converted.getAmountInBaseCurrency();
            totals.add(
                    transaction,
                    splits.getOrDefault(transaction.getId(), List.of()),
                    criteria,
                    categoryIds,
                    amount,
                    currency);
        }
        return totals.response(matching.size(), currency, complete);
    }

    /**
     * Helper method to validate transaction request before saving.
     *
     * <p>Validates:
     *
     * <ul>
     *   <li>Account ownership - user must own the account
     *   <li>For TRANSFER: toAccountId is provided and different from accountId
     *   <li>For TRANSFER: categoryId should be null
     * </ul>
     *
     * @param userId the user ID
     * @param request the transaction request
     * @throws InvalidTransactionException if validation fails
     * @throws AccountNotFoundException if account doesn't exist or doesn't belong to user
     * @throws CategoryNotFoundException if category doesn't exist or doesn't belong to user
     */
    private void validateTransactionRequest(Long userId, TransactionRequest request) {
        validateTransactionRequest(userId, request, null);
    }

    private void validateTransactionRequest(
            Long userId, TransactionRequest request, Transaction existing) {
        if (request.getValuationChange() != null
                && (request.getValuationChange().signum() < 0
                        || (request.getValuationChange().signum() != 0
                                && request.getMovementType()
                                        != MovementType.CAPITAL_IMPROVEMENT))) {
            throw new InvalidTransactionException(
                    "A valuation increase must be non-negative and belong to an improvement");
        }
        if (request.getType() != TransactionType.TRANSFER && request.getToAccountId() != null) {
            throw new InvalidTransactionException(
                    "Only transfers may specify a destination account");
        }
        if ((request.getMovementType() == MovementType.CAPITAL_IMPROVEMENT
                        || request.getMovementType() == MovementType.MAINTENANCE)
                && request.getType() != TransactionType.EXPENSE) {
            throw new InvalidTransactionException(
                    "Property and asset cost movements must be expenses");
        }
        if (request.getLiabilityId() != null) {
            if (request.getMovementType() == null) {
                request.setMovementType(
                        request.getType() == TransactionType.INCOME
                                ? MovementType.DISBURSEMENT
                                : MovementType.REPAYMENT);
            }
            boolean draw = request.getMovementType() == MovementType.DISBURSEMENT;
            boolean payment = request.getMovementType() == MovementType.REPAYMENT;
            boolean charge = isLiabilityCharge(request.getMovementType());
            if ((!draw && !payment && !charge)
                    || (draw && request.getType() != TransactionType.INCOME)
                    || (!draw && request.getType() != TransactionType.EXPENSE)) {
                throw new InvalidTransactionException(
                        "Invalid liability movement direction or classification");
            }
        } else if (request.getPrincipalAmount() != null
                || (isLiabilityCharge(request.getMovementType()) && !isSavingsInterest(request))
                || request.getMovementType() == MovementType.REPAYMENT) {
            throw new InvalidTransactionException(
                    "A principal or charge movement requires a liability");
        }
        // Validate account ownership
        Account account =
                accountRepository
                        .findByIdAndUserId(request.getAccountId(), userId)
                        .orElseThrow(
                                () ->
                                        AccountNotFoundException.byIdAndUser(
                                                request.getAccountId(), userId));

        if (request.getSplits() != null && !request.getSplits().isEmpty()) {
            if (request.getSplits().stream().anyMatch(java.util.Objects::isNull)) {
                throw new InvalidTransactionException("Missing split line");
            }
            if (request.getType() == TransactionType.TRANSFER) {
                throw new InvalidTransactionException(
                        "Use an income or expense as the split statement total");
            }
            boolean mixed =
                    request.getSplits().stream()
                            .anyMatch(
                                    line ->
                                            line.getToAccountId() != null
                                                    || line.getDirection() != null
                                                            && line.getDirection()
                                                                    != request.getType());
            if (mixed
                    && (request.getLiabilityId() != null
                            || request.getAssetId() != null
                            || request.getRealEstateId() != null
                            || request.getMovementType() != null
                            || request.getInvestment() != null
                            || request.getSplits().stream()
                                    .anyMatch(line -> line.getLoanComponent() != null))) {
                throw new InvalidTransactionException(
                        "A mixed payment cannot also be a linked instrument movement");
            }
            if (mixed) {
                request.setCategoryId(null);
                request.setToAccountId(null);
            }
        }
        // Validate transfer-specific rules
        if (request.getType() == TransactionType.TRANSFER) {
            // TRANSFER must have destination account
            if (request.getToAccountId() == null) {
                throw InvalidTransactionException.transferMissingDestination();
            }

            // TRANSFER must have different source and destination
            if (request.getAccountId().equals(request.getToAccountId())) {
                throw InvalidTransactionException.sameTransferAccounts(request.getAccountId());
            }

            // TRANSFER should not have category
            if (request.getCategoryId() != null) {
                throw InvalidTransactionException.transferWithCategory();
            }

            // Verify destination account ownership
            accountRepository
                    .findByIdAndUserId(request.getToAccountId(), userId)
                    .orElseThrow(
                            () ->
                                    AccountNotFoundException.byIdAndUser(
                                            request.getToAccountId(), userId));
        }

        // Validate category if provided
        if (request.getCategoryId() != null) {
            categoryRepository
                    .findByIdAndUserId(request.getCategoryId(), userId)
                    .orElseThrow(
                            () ->
                                    CategoryNotFoundException.byIdAndUser(
                                            request.getCategoryId(), userId));
        }

        if (request.getSplits() != null) {
            for (org.openfinance.dto.TransactionSplitRequest split : request.getSplits()) {
                if (split.getCategoryId() == null) {
                    continue;
                }
                categoryRepository
                        .findByIdAndUserId(split.getCategoryId(), userId)
                        .orElseThrow(
                                () ->
                                        CategoryNotFoundException.byIdAndUser(
                                                split.getCategoryId(), userId));
            }
        }

        // Validate amount at service level (defensive - DTO validation should have
        // already enforced this)
        if (request.getAmount() == null || request.getAmount().compareTo(BigDecimal.ZERO) <= 0) {
            throw InvalidTransactionException.invalidAmount(String.valueOf(request.getAmount()));
        }

        // Task 6 (deferred minor): a transaction may link to at most ONE instrument — a movement
        // cannot simultaneously hit a liability balance and a property/asset cost basis.
        int linkedInstruments = 0;
        if (request.getLiabilityId() != null) {
            linkedInstruments++;
        }
        if (request.getRealEstateId() != null) {
            linkedInstruments++;
        }
        if (request.getAssetId() != null) {
            linkedInstruments++;
        }
        if (linkedInstruments > 1) {
            throw new InvalidTransactionException(
                    "A transaction can link to at most one of liabilityId, realEstateId or"
                            + " assetId — split the movement into separate transactions instead.");
        }

        validateInstrumentReferences(userId, request, existing);

        // Validate currency matches source account currency. For all transaction types
        // the
        // amount is expressed in the source account's currency (for TRANSFER it's the
        // source).
        String accountCurrency = account.getCurrency();
        if (request.getType() == TransactionType.TRANSFER
                && accountCurrency != null
                && !accountCurrency.isBlank()) {
            if (!accountCurrency.equalsIgnoreCase(request.getCurrency())) {
                throw InvalidTransactionException.currencyMismatch(
                        accountCurrency, request.getCurrency());
            }
        }

        validateConversionDetails(request);
    }

    private void validateConversionDetails(TransactionRequest request) {
        // Original-conversion fields are persisted so the edit form can restore the pre-conversion
        // amount/currency. The frontend sends all three together or none — enforce all-or-nothing.
        boolean anyOriginal =
                request.getOriginalAmount() != null
                        || request.getOriginalCurrency() != null
                        || request.getConversionRate() != null;
        if (anyOriginal) {
            boolean valid =
                    request.getOriginalAmount() != null
                            && request.getOriginalCurrency() != null
                            && request.getConversionRate() != null
                            && request.getOriginalAmount().compareTo(BigDecimal.ZERO) > 0
                            && request.getConversionRate().compareTo(BigDecimal.ZERO) > 0
                            && request.getOriginalCurrency().matches("(?i)[a-z]{3,10}");
            if (!valid) {
                throw InvalidTransactionException.incompleteConversionDetails();
            }
            validateConversionAmounts(request);
        }
    }

    private void validateInstrumentReferences(
            Long userId, TransactionRequest request, Transaction existing) {
        if (request.getMovementType() == MovementType.DISBURSEMENT
                && request.getTrancheId() != null) {
            LiabilityTranche tranche =
                    liabilityTrancheRepository
                            .findByIdAndUserId(request.getTrancheId(), userId)
                            .orElseThrow(
                                    () -> new InvalidTransactionException("Tranche not found"));
            if (request.getLiabilityId() == null
                    || !request.getLiabilityId().equals(tranche.getLiabilityId())) {
                throw new InvalidTransactionException("Tranche does not belong to this liability");
            }
        }
        if (request.getRealEstateId() != null
                && !realEstateRepository.existsByIdAndUserId(request.getRealEstateId(), userId)) {
            throw RealEstatePropertyNotFoundException.byIdAndUser(
                    request.getRealEstateId(), userId);
        }
        if (request.getAssetId() != null
                && !assetRepository.existsByIdAndUserId(request.getAssetId(), userId)) {
            throw AssetNotFoundException.byIdAndUser(request.getAssetId(), userId);
        }
        validateCostTarget(userId, request);
        if (request.getLiabilityId() != null) {
            Liability liability =
                    liabilityRepository
                            .findByIdAndUserId(request.getLiabilityId(), userId)
                            .orElseThrow(
                                    () ->
                                            LiabilityNotFoundException.byIdAndUser(
                                                    request.getLiabilityId(), userId));
            LoanPostingPolicy.validateLink(liability, request, existing);
        }
    }

    private void validateCostTarget(Long userId, TransactionRequest request) {
        if (request.getMovementType() != MovementType.CAPITAL_IMPROVEMENT
                && request.getMovementType() != MovementType.MAINTENANCE) return;
        if (request.getRealEstateId() != null) {
            org.openfinance.entity.RealEstateProperty property =
                    realEstateRepository
                            .findByIdAndUserId(request.getRealEstateId(), userId)
                            .orElseThrow();
            if (!property.isActive())
                throw new InvalidTransactionException(
                        "Restore the property before adding expenses");
            validateCostDates(
                    property.getAcquisitionType(),
                    property.getPurchaseDate(),
                    property.getSoldDate(),
                    request.getDate());
        }
        if (request.getAssetId() != null) {
            org.openfinance.entity.Asset asset =
                    assetRepository.findByIdAndUserId(request.getAssetId(), userId).orElseThrow();
            if (!asset.isPhysical())
                throw org.openfinance.exception.InvalidAssetStateException.improvementNotPhysical(
                        asset.getId(), String.valueOf(asset.getType()));
            validateCostDates(
                    asset.getAcquisitionType(),
                    asset.getPurchaseDate(),
                    asset.getSoldDate(),
                    request.getDate());
        }
    }

    private void validateCostDates(
            org.openfinance.entity.AcquisitionType acquisition,
            LocalDate acquired,
            LocalDate sold,
            LocalDate date) {
        if (acquisition == org.openfinance.entity.AcquisitionType.PLANNED
                || (acquired != null && date.isBefore(acquired))
                || (sold != null && date.isAfter(sold))
                || date.isAfter(ReportingClock.today())) {
            throw new InvalidTransactionException(
                    "Record upkeep during ownership; link purchase payments separately");
        }
    }

    private void validateConversionAmounts(TransactionRequest request) {
        BigDecimal original = request.getOriginalAmount();
        BigDecimal rate = request.getConversionRate();
        if (request.getOriginalCurrency().equalsIgnoreCase(request.getCurrency())) {
            if (rate.compareTo(BigDecimal.ONE) != 0
                    || original.compareTo(request.getAmount()) != 0) {
                throw new InvalidTransactionException(
                        "Same-currency amounts require a rate of one and equal amounts");
            }
            return;
        }
        // Allow rounding in each currency's units and the form's inverse rate (8+ places).
        BigDecimal halfOriginalUnit =
                new BigDecimal("0.5")
                        .movePointLeft(
                                org.openfinance.util.MoneyPrecision.scale(
                                        request.getOriginalCurrency()));
        BigDecimal halfBookedUnit =
                new BigDecimal("0.5")
                        .movePointLeft(
                                org.openfinance.util.MoneyPrecision.scale(request.getCurrency()));
        BigDecimal halfRateUnit = new BigDecimal("0.5").movePointLeft(Math.max(8, rate.scale()));
        BigDecimal tolerance =
                halfOriginalUnit
                        .multiply(rate)
                        .add(original.multiply(halfRateUnit))
                        .add(halfBookedUnit);
        if (original.multiply(rate).subtract(request.getAmount()).abs().compareTo(tolerance) > 0) {
            throw new InvalidTransactionException(
                    "Original amount and conversion rate do not reconcile with the transaction amount");
        }
    }

    /**
     * Resolve or create a Payee entity and set payeeId on the transaction. If the transaction's
     * payee string is blank, payeeId is set to null.
     */
    private void resolveAndLinkPayee(Transaction transaction, Long userId) {
        String payeeName = transaction.getPayee();
        if (payeeName == null || payeeName.isBlank()) {
            transaction.setPayeeId(null);
            return;
        }
        String trimmed = payeeName.trim();
        // Name is encrypted — SQL equality on ciphertext won't match.
        // Fetch all payees visible to user and match in Java.
        org.openfinance.entity.Payee existing =
                payeeRepository.findAllByUser(userId).stream()
                        .filter(p -> p.getName() != null && p.getName().equalsIgnoreCase(trimmed))
                        .findFirst()
                        .orElse(null);
        if (existing != null) {
            transaction.setPayeeId(existing.getId());
            return;
        }
        org.openfinance.entity.Payee newPayee =
                org.openfinance.entity.Payee.builder()
                        .name(trimmed)
                        .userId(userId)
                        .isSystem(false)
                        .isActive(true)
                        .build();
        transaction.setPayeeId(payeeRepository.save(newPayee).getId());
    }

    /**
     * Look up the Currency entity by the transaction's currency code and set currencyId. If the
     * currency code is not found in the currencies table, currencyId is set to null.
     */
    private void resolveAndLinkCurrency(Transaction transaction) {
        String code = transaction.getCurrency();
        if (code == null || code.isBlank()) {
            transaction.setCurrencyId(null);
            return;
        }
        transaction.setCurrencyId(
                currencyRepository.findByCode(code).map(c -> c.getId()).orElse(null));
    }

    /**
     * Copies the original-conversion fields from the request onto the entity. Called on both create
     * and update so that omitting them (no conversion) writes {@code null} — clearing any prior
     * conversion on update (the update mapper ignores nulls). Set unconditionally.
     */
    private void applyConversionFields(Transaction transaction, TransactionRequest request) {
        transaction.setOriginalAmount(request.getOriginalAmount());
        transaction.setOriginalCurrency(request.getOriginalCurrency());
        transaction.setConversionRate(request.getConversionRate());
    }

    /**
     * Helper method to encrypt sensitive fields before saving.
     *
     * <p>Encrypts description and notes fields if they are provided.
     *
     * <p>Requirement REQ-2.18: Encryption at rest for sensitive fields
     *
     * @param transaction the transaction entity to update
     * @param request the transaction request with plaintext values
     * @param encryptionKey the encryption key
     */
    private void encryptSensitiveFields(Transaction transaction, TransactionRequest request) {
        // JPA converter handles encryption — just set plain text
        if (request.getDescription() != null) {
            if (!request.getDescription().isBlank()) {
                transaction.setDescription(request.getDescription());
            } else {
                // Explicit empty -> clear the field
                transaction.setDescription(null);
            }
        }

        if (request.getNotes() != null) {
            if (!request.getNotes().isBlank()) {
                transaction.setNotes(request.getNotes());
            } else {
                // Explicit empty -> clear the field
                transaction.setNotes(null);
            }
        }
    }

    private Map<String, List<Transaction>> transferLegs(
            List<Transaction> transactions, Long userId) {
        List<String> ids =
                transactions.stream()
                        .map(Transaction::getTransferId)
                        .filter(java.util.Objects::nonNull)
                        .distinct()
                        .toList();
        Map<String, List<Transaction>> result = new java.util.HashMap<>();
        for (int start = 0; start < ids.size(); start += 500) {
            transactionRepository
                    .findTransferLegs(userId, ids.subList(start, Math.min(start + 500, ids.size())))
                    .forEach(
                            leg ->
                                    result.computeIfAbsent(
                                                    leg.getTransferId(),
                                                    key -> new java.util.ArrayList<>())
                                            .add(leg));
        }
        return result;
    }

    private List<TransactionResponse> toResponsesWithDecryption(
            List<Transaction> transactions, Long userId) {
        Map<String, List<Transaction>> transfers = transferLegs(transactions, userId);
        return transactions.stream()
                .map(
                        transaction ->
                                toResponseWithDecryption(
                                        transaction,
                                        transaction.getTransferId() == null
                                                ? List.of()
                                                : transfers.getOrDefault(
                                                        transaction.getTransferId(), List.of())))
                .toList();
    }

    public TransactionResponse toResponseWithDecryption(Transaction transaction) {
        return toResponseWithDecryption(
                transaction,
                transaction == null || transaction.getTransferId() == null
                        ? List.of()
                        : transactionRepository.findByTransferId(transaction.getTransferId()));
    }

    private TransactionResponse toResponseWithDecryption(
            Transaction transaction, List<Transaction> transferLegs) {

        if (transaction == null) {
            return null;
        }

        // Entity converters have already decrypted these fields.
        String decryptedDescription = transaction.getDescription();
        String decryptedNotes = transaction.getNotes();

        // Create response with basic fields
        TransactionResponse response = transactionMapper.toResponse(transaction);
        if (transaction.getMovementType() == MovementType.CAPITAL_IMPROVEMENT)
            response.setValuationChange(
                    org.openfinance.util.ValuationContributions.amount(transaction));
        if (transaction.getInvestmentQuantity() != null && transaction.getAssetId() != null) {
            assetRepository
                    .findByIdAndUserId(transaction.getAssetId(), transaction.getUserId())
                    .ifPresent(
                            asset -> {
                                response.setAssetName(asset.getName());
                                response.setInvestmentCurrency(asset.getCurrency());
                            });
        }
        if (transaction.getLiabilityId() != null && transaction.getPrincipalAmount() != null) {
            response.setPrincipalAllocations(
                    liabilityTrancheService.allocations(
                            transaction.getUserId(), transaction.getId()));
        }
        response.setDescription(decryptedDescription);
        response.setNotes(decryptedNotes);

        // Populate denormalized account name (already decrypted by JPA converter)
        accountRepository
                .findByIdAndUserId(transaction.getAccountId(), transaction.getUserId())
                .ifPresent(
                        account -> {
                            response.setAccountName(account.getName());
                        });

        // Populate denormalized destination account name for transfers
        if (transaction.getToAccountId() != null) {
            accountRepository
                    .findByIdAndUserId(transaction.getToAccountId(), transaction.getUserId())
                    .ifPresent(
                            toAccount -> {
                                response.setToAccountName(toAccount.getName());
                            });
        }

        // Populate denormalized category fields
        if (transaction.getCategoryId() != null) {
            categoryRepository
                    .findByIdAndUserId(transaction.getCategoryId(), transaction.getUserId())
                    .ifPresent(
                            category -> {
                                // Category name already decrypted by JPA converter
                                String categoryName;
                                if (category.getIsSystem()) {
                                    categoryName =
                                            (category.getNameKey() != null)
                                                    ? messageSource.getMessage(
                                                            category.getNameKey(),
                                                            null,
                                                            category.getName(),
                                                            LocaleContextHolder.getLocale())
                                                    : category.getName();
                                } else {
                                    categoryName = category.getName();
                                }
                                response.setCategoryName(categoryName);
                                response.setCategoryIcon(category.getIcon());
                                response.setCategoryColor(category.getColor());
                            });
        }

        // Populate split details (REQ-SPL-2.3, REQ-SPL-2.4)
        if (transaction.getId() != null) {
            List<TransactionSplitResponse> splits =
                    transactionSplitService.getSplitsForTransaction(transaction.getId());
            response.setHasSplits(!splits.isEmpty());
            response.setSplits(splits.isEmpty() ? null : splits);
        }

        populateTransferFields(response, transaction, transferLegs);

        // Populate currency conversion fields (Requirement REQ-9.1)
        populateConversionFields(response, transaction);

        return response;
    }

    private void populateTransferFields(
            TransactionResponse response, Transaction transaction, List<Transaction> transferLegs) {
        if (transaction.getTransferId() != null && transferLegs.size() < 2) {
            transactionSplitService
                    .owningSplit(transaction.getId(), transaction.getUserId())
                    .ifPresent(
                            line -> {
                                response.setSplitParentId(line.getTransactionId());
                                response.setTransferAmount(line.getAmount());
                                response.setTransferCurrency(line.getTransaction().getCurrency());
                            });
        }
        transferLegs.stream()
                .filter(leg -> java.util.Objects.equals(leg.getUserId(), transaction.getUserId()))
                .filter(leg -> !java.util.Objects.equals(leg.getId(), transaction.getId()))
                .filter(leg -> leg.getType() != transaction.getType())
                .findFirst()
                .ifPresent(
                        leg -> {
                            response.setTransferAmount(leg.getAmount());
                            response.setTransferCurrency(leg.getCurrency());
                            response.setTransferOriginalAmount(leg.getOriginalAmount());
                            response.setTransferOriginalCurrency(leg.getOriginalCurrency());
                            response.setTransferConversionRate(leg.getConversionRate());
                        });
    }

    /** Reports booked base-currency legs exactly; other conversions use the transaction date. */
    private void populateConversionFields(TransactionResponse response, Transaction transaction) {
        CurrencyConversionHelper.ConversionResult result =
                currencyConversionHelper.convertTransaction(
                        transaction, response.getTransferAmount(), response.getTransferCurrency());
        response.setBaseCurrency(result.baseCurrency());
        response.setAmountInBaseCurrency(result.amountInBaseCurrency());
        response.setExchangeRate(result.exchangeRate());
        response.setIsConverted(result.converted());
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
     * Gets all split lines for a specific transaction, verifying ownership.
     *
     * <p>Requirement REQ-SPL-2.5: Retrieve splits for a transaction via dedicated endpoint
     *
     * @param transactionId the ID of the transaction whose splits to retrieve
     * @param userId the ID of the requesting user (ownership check)
     * @param encryptionKey the AES-256 encryption key for decrypting split descriptions
     * @return list of split responses (may be empty if no splits exist)
     * @throws TransactionNotFoundException if transaction not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public List<TransactionSplitResponse> getSplitsForTransaction(Long transactionId, Long userId) {
        if (transactionId == null) {
            throw new IllegalArgumentException("Transaction ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Verify ownership (Requirement REQ-3.2: Authorization)
        transactionRepository
                .findByIdAndUserId(transactionId, userId)
                .orElseThrow(() -> TransactionNotFoundException.byIdAndUser(transactionId, userId));

        return transactionSplitService.getSplitsForTransaction(transactionId);
    }

    /**
     * Gets all unique tags used by the user's transactions.
     *
     * <p>Requirement REQ-2.3.7: Tag support for flexible categorization
     *
     * @param userId The ID of the user
     * @return List of tag strings with usage counts, sorted by frequency (most used first)
     * @throws IllegalArgumentException if userId is null
     */
    public List<TagInfo> getAllTagsForUser(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        log.debug("Fetching all tags for user with id={}", userId);

        // Get all transactions for the user and filter out deleted ones
        List<Transaction> transactions =
                transactionRepository.findByUserId(userId).stream()
                        .filter(t -> !Boolean.TRUE.equals(t.getIsDeleted()))
                        .collect(Collectors.toList());

        Map<Long, List<String>> splitTags = splitTagsFor(transactions);
        // Count each tag once per transaction, including tags on its parts.
        java.util.Map<String, Long> tagCounts =
                transactions.stream()
                        .flatMap(t -> transactionTags(t, splitTags).distinct())
                        .collect(Collectors.groupingBy(tag -> tag, Collectors.counting()));

        // Convert to TagInfo objects and sort by count (descending)
        List<TagInfo> tagInfos =
                tagCounts.entrySet().stream()
                        .map(entry -> new TagInfo(entry.getKey(), entry.getValue()))
                        .sorted((a, b) -> Long.compare(b.count(), a.count()))
                        .collect(Collectors.toList());

        log.debug("Found {} unique tags for user id={}", tagInfos.size(), userId);
        return tagInfos;
    }

    /**
     * Gets the most popular tags for the user.
     *
     * <p>Returns up to the specified limit of tags, sorted by frequency of use.
     *
     * <p>Requirement REQ-2.3.7: Tag autocomplete support
     *
     * @param userId The ID of the user
     * @param limit Maximum number of tags to return
     * @return List of most popular tag strings
     * @throws IllegalArgumentException if userId is null or limit is less than 1
     */
    public List<String> getPopularTags(Long userId, int limit) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (limit < 1) {
            throw new IllegalArgumentException("Limit must be at least 1");
        }

        log.debug("Fetching top {} popular tags for user id={}", limit, userId);

        return getAllTagsForUser(userId).stream()
                .limit(limit)
                .map(TagInfo::tag)
                .collect(Collectors.toList());
    }

    /**
     * Finds transactions by tag for a specific user.
     *
     * <p>Returns all transactions that contain the specified tag (case-insensitive match).
     *
     * <p>Requirement REQ-2.3.7: Tag-based filtering
     *
     * @param userId The ID of the user
     * @param tag The tag to search for (case-insensitive)
     * @param encryptionKey The encryption key for decrypting transaction fields
     * @return List of transactions containing the tag
     * @throws IllegalArgumentException if userId, tag, or encryptionKey is null
     */
    public List<TransactionResponse> getTransactionsByTag(Long userId, String tag) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (tag == null || tag.isBlank()) {
            throw new IllegalArgumentException("Tag cannot be null or empty");
        }
        log.debug("Fetching transactions with tag '{}' for user id={}", tag, userId);

        String normalizedTag = tag.trim().toLowerCase(java.util.Locale.ROOT);

        // Get all transactions for the user and filter out deleted ones
        List<Transaction> transactions =
                transactionRepository.findByUserId(userId).stream()
                        .filter(t -> !Boolean.TRUE.equals(t.getIsDeleted()))
                        .collect(Collectors.toList());

        // Filter transactions that contain the tag (case-insensitive)
        Map<Long, List<String>> splitTags = splitTagsFor(transactions);
        List<Transaction> matchingTransactions =
                transactions.stream()
                        .filter(
                                t ->
                                        transactionTags(t, splitTags)
                                                .map(
                                                        value ->
                                                                value.toLowerCase(
                                                                        java.util.Locale.ROOT))
                                                .anyMatch(normalizedTag::equals))
                        .collect(Collectors.toList());

        log.debug(
                "Found {} transactions with tag '{}' for user id={}",
                matchingTransactions.size(),
                tag,
                userId);

        // Convert to responses with decryption
        return toResponsesWithDecryption(matchingTransactions, userId);
    }

    private Map<Long, List<String>> splitTagsFor(List<Transaction> transactions) {
        return transactionSplitService.getTagsForTransactions(
                transactions.stream().map(Transaction::getId).toList());
    }

    private java.util.stream.Stream<String> transactionTags(
            Transaction transaction, Map<Long, List<String>> splitTags) {
        return java.util.stream.Stream.concat(
                        java.util.Arrays.stream(
                                transaction.getTags() == null
                                        ? new String[0]
                                        : transaction.getTags().split(",")),
                        splitTags.getOrDefault(transaction.getId(), List.of()).stream())
                .map(String::trim)
                .filter(tag -> !tag.isEmpty());
    }

    /**
     * Retrieves all non-deleted transactions for a specific user.
     *
     * <p>Results are ordered by transaction date descending (newest first). Sensitive fields are
     * decrypted using the provided encryption key.
     *
     * @param userId the user ID
     * @param encryptionKey the encryption key for decrypting transaction fields
     * @return list of decrypted transaction responses
     */
    @Transactional(readOnly = true)
    public List<TransactionResponse> getAllTransactions(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Fetching all transactions for user id={}", userId);

        return toResponsesWithDecryption(transactionRepository.findByUserId(userId), userId);
    }

    /**
     * Inner record class to represent a tag with its usage count.
     *
     * <p>Used for returning tag statistics and popularity information.
     *
     * @param tag The tag string
     * @param count The number of times this tag is used
     */
    public record TagInfo(String tag, Long count) {}

    /**
     * Indexes a transaction's searchable fields as blind-index tokens. Uses HMAC-based tokens via
     * SearchTokenService for privacy-preserving search.
     */
    private void indexTransactionInFts(
            Long transactionId,
            Long userId,
            String description,
            String notes,
            String tags,
            String payee) {
        try {
            SecretKey key = org.openfinance.security.EncryptionContext.getKey();
            if (key == null) {
                log.debug(
                        "No encryption key in context — skipping search token indexing for tx {}",
                        transactionId);
                return;
            }
            SecretKey searchKey = searchTokenService.deriveSearchKey(key);
            searchTokenService.indexEntity(
                    userId,
                    "TRANSACTION",
                    transactionId,
                    java.util.List.of(
                            new String[] {"description", description},
                            new String[] {"notes", notes},
                            new String[] {"tags", tags},
                            new String[] {"payee", payee}),
                    searchKey);
        } catch (Exception e) {
            log.warn(
                    "Failed to index transaction {} search tokens: {}",
                    transactionId,
                    e.getMessage());
        }
    }

    /**
     * Public entry point for indexing a transaction entity into the search token table. Used by
     * services that save transactions directly (e.g. ImportService).
     */
    public void syncTransactionFts(
            Transaction transaction, String plainDescription, String plainNotes) {
        indexTransactionInFts(
                transaction.getId(),
                transaction.getUserId(),
                plainDescription,
                plainNotes,
                transaction.getTags(),
                transaction.getPayee());
    }

    /** Removes a transaction's search tokens. */
    private void removeTransactionFromFts(Long transactionId) {
        try {
            searchTokenService.removeEntity("TRANSACTION", transactionId);
        } catch (Exception e) {
            log.warn(
                    "Failed to remove search tokens for transaction {}: {}",
                    transactionId,
                    e.getMessage());
        }
    }

    /**
     * Deletes all monthly net worth snapshots whose {@code snapshotDate < transactionDate}.
     *
     * <p>Why those snapshots? The backfill algorithm computes a historical balance at targetDate T
     * by taking the current account balance and reversing every transaction whose {@code date > T}.
     * So any transaction at date D is part of the reversal set for every snapshot where {@code
     * snapshotDate < D}. When D changes (create, update, delete), those snapshots are stale and
     * must be recomputed.
     *
     * <p>After deletion the existing auto-backfill logic in {@code
     * DashboardController.getNetWorthHistory()} rebuilds the missing snapshots on the next chart
     * request — completely transparent to the user.
     */
    private void invalidateSnapshotsFor(Long userId, LocalDate transactionDate) {
        if (transactionDate == null || transactionDate.isAfter(ReportingClock.today())) return;
        netWorthRepository.deleteByUserIdAndSnapshotDateBetween(
                userId, transactionDate.withDayOfMonth(1), ReportingClock.today());
    }

    // ========== Linked liability / property balance sync (Task 3) ==========

    /**
     * Applies the liability / property balance effects of a newly created (or updated) transaction
     * linked to an instrument.
     *
     * <p>DISBURSEMENT movements increase the liability balance by the full amount; every other
     * movement reduces it by the principal leg only (total minus categorized splits). {@code
     * CAPITAL_IMPROVEMENT} movements increase the property's current value.
     *
     * <p><strong>FX legs (Task 9 decision):</strong> when the paying account's currency differs
     * from the liability's currency, the transaction row stays account-native (amount/currency in
     * the account currency — the existing account machinery is untouched) and the conversion fields
     * carry the liability-currency view: {@code originalCurrency} = liability currency (enforced by
     * the guard inside), {@code originalAmount} = movement total in the liability currency, {@code
     * conversionRate} = liability→account rate ({@code originalAmount × rate ≈ amount}). The
     * liability leg therefore moves by the principal computed from {@code originalAmount}, with
     * categorized splits converted by the stored rate via {@link PrincipalLegs#ofConverted}.
     * Improvement legs apply the instrument-currency total the same way.
     *
     * @param userId the owner's ID
     * @param transaction the transaction carrying the (post-mapper) instrument links
     * @param request the request carrying amounts, splits and currencies
     */
    private void applyLinkedMovements(
            Long userId, Transaction transaction, TransactionRequest request) {
        if (transaction.getLiabilityId() != null) {
            Liability liability =
                    liabilityRepository
                            .findByIdAndUserId(transaction.getLiabilityId(), userId)
                            .orElseThrow(
                                    () ->
                                            LiabilityNotFoundException.byIdAndUser(
                                                    transaction.getLiabilityId(), userId));

            // Currency guard: the liability's currency must match the movement currency. When a
            // conversion was applied the original currency is what the user actually moved.
            if (liability.getRepresentedByAccountId() != null) {
                throw new InvalidTransactionException(
                        "Record payments as transfers to the linked credit-card account; its ledger owns this balance");
            }
            String movementCurrency =
                    request.getOriginalCurrency() != null
                            ? request.getOriginalCurrency()
                            : request.getCurrency();
            if (movementCurrency != null
                    && liability.getCurrency() != null
                    && !liability.getCurrency().equalsIgnoreCase(movementCurrency)) {
                throw InvalidTransactionException.liabilityCurrencyMismatch(
                        movementCurrency, liability.getCurrency(), liability.getId());
            }

            // FX legs (Task 9): on a converted movement the liability-currency total is the
            // originalAmount (originalCurrency == liability currency, enforced by the guard
            // above); splits stay account-native and are converted by the stored rate inside
            // principalLegOf.
            boolean converted = isConvertedMovement(request);
            BigDecimal liabilityTotal =
                    converted ? request.getOriginalAmount() : request.getAmount();

            BigDecimal principal = BigDecimal.ZERO;
            if (transaction.getMovementType() != MovementType.DISBURSEMENT) {
                principal = request.getPrincipalAmount();
                if (principal == null) {
                    principal =
                            isLiabilityCharge(transaction.getMovementType())
                                    ? BigDecimal.ZERO
                                    : principalLegOf(
                                            liabilityTotal,
                                            request.getSplits(),
                                            request.getConversionRate());
                }
                if (principal.signum() < 0
                        || principal.compareTo(liabilityTotal) > 0
                        || (isLiabilityCharge(transaction.getMovementType())
                                && principal.signum() != 0)) {
                    throw new InvalidTransactionException(
                            "Invalid principal component for this payment");
                }
                if (request.getPrincipalAmount() == null
                        && request.getCategoryId() != null
                        && (request.getSplits() == null || request.getSplits().isEmpty())
                        && categoryRepository
                                .findByIdAndUserId(request.getCategoryId(), userId)
                                .map(
                                        c ->
                                                java.util.Set.of(
                                                                "category.interest.expense",
                                                                "category.insurance",
                                                                "category.bank.fees")
                                                        .contains(
                                                                c.getNameKey() == null
                                                                        ? ""
                                                                        : c.getNameKey()))
                                .orElse(false)) {
                    principal = BigDecimal.ZERO;
                }
            }
            transaction.setPrincipalAmount(principal);
            transactionRepository.save(transaction);
            if (LoanPostingPolicy.isHistorical(
                    liability, transaction.getDate(), transaction.getCreatedAt())) return;
            BigDecimal delta =
                    transaction.getMovementType() == MovementType.DISBURSEMENT
                            ? liabilityTotal
                            : principal.negate();

            // Validate the existing position before adding more borrowing.
            if (transaction.getMovementType() == MovementType.DISBURSEMENT
                    && !liabilityTrancheRepository
                            .findByLiabilityIdAndUserId(liability.getId(), userId)
                            .isEmpty()) {
                liabilityTrancheService.assertDisbursementAllowed(liability, userId);
            }

            // Record the draw's dated principal before applying the balance delta.
            if (transaction.getMovementType() == MovementType.DISBURSEMENT
                    && transaction.getTrancheId() != null) {
                markTrancheDrawn(
                        userId, liability, transaction.getTrancheId(), delta, request.getDate());
            }

            // Persist all tranche/opening-debt allocations before adjusting the total.
            if (transaction.getMovementType() == MovementType.REPAYMENT) {
                liabilityTrancheService.allocateRepayment(
                        userId, liability, transaction, delta.negate());
            }
            adjustLiabilityBalance(liability, delta);
        }

        applyImprovementLeg(userId, transaction.getRealEstateId(), true, request, transaction);
        applyImprovementLeg(userId, transaction.getAssetId(), false, request, transaction);
    }

    /**
     * Applies the explicit CAPITAL_IMPROVEMENT valuation change in the item's currency,
     * independently of its expense and capitalized cost. Legacy movements without an explicit
     * valuation retain their original contribution. The movement's original currency, when present,
     * is checked against the item's currency by the target service.
     */
    private void applyImprovementLeg(
            Long userId,
            Long instrumentId,
            boolean property,
            TransactionRequest request,
            Transaction transaction) {
        if (instrumentId == null || request.getMovementType() != MovementType.CAPITAL_IMPROVEMENT) {
            return;
        }
        String movementCurrency =
                request.getOriginalCurrency() != null
                        ? request.getOriginalCurrency()
                        : request.getCurrency();
        BigDecimal instrumentTotal =
                org.openfinance.util.ValuationContributions.amount(transaction);
        if (property) {
            realEstateService.applyCapitalImprovement(
                    instrumentId,
                    userId,
                    instrumentTotal,
                    request.getDate(),
                    movementCurrency,
                    transaction.getCreatedAt());
        } else {
            assetService.applyCapitalImprovement(
                    instrumentId,
                    userId,
                    instrumentTotal,
                    request.getDate(),
                    movementCurrency,
                    transaction.getCreatedAt());
        }
    }

    private void setValuationChange(
            Transaction transaction, TransactionRequest request, ReversibleMovement previous) {
        if (request.getMovementType() != MovementType.CAPITAL_IMPROVEMENT) {
            transaction.setValuationChange(null);
            return;
        }
        BigDecimal change = request.getValuationChange();
        if (change == null)
            change =
                    previous != null && previous.movementType() == MovementType.CAPITAL_IMPROVEMENT
                            ? previous.valuationChange()
                            : BigDecimal.ZERO;
        transaction.setValuationChange(change);
    }

    /** True when the request carries a full conversion triple (FX movement). */
    private boolean isConvertedMovement(TransactionRequest request) {
        return request.getOriginalCurrency() != null && request.getConversionRate() != null;
    }

    /**
     * Principal leg of a movement total: plain subtraction, or rate-converted when the total is
     * expressed in the linked instrument's currency while the splits are account-native. The
     * arithmetic lives in {@link PrincipalLegs} — the single shared source.
     */
    private BigDecimal principalLegOf(
            BigDecimal total, List<TransactionSplitRequest> splits, BigDecimal conversionRate) {
        if (total == null) {
            return BigDecimal.ZERO;
        }
        BigDecimal categorized = BigDecimal.ZERO;
        if (splits != null) {
            for (TransactionSplitRequest split : splits) {
                if (split.getLoanComponent() != null
                        ? split.getLoanComponent() != org.openfinance.entity.LoanComponent.PRINCIPAL
                        : split.getCategoryId() != null) {
                    categorized = categorized.add(split.getAmount());
                }
            }
        }
        if (conversionRate != null) {
            return PrincipalLegs.ofConverted(total, categorized, conversionRate);
        }
        return PrincipalLegs.of(total, categorized);
    }

    private boolean isLiabilityCharge(MovementType type) {
        return type == MovementType.INTEREST
                || type == MovementType.INSURANCE
                || type == MovementType.FEE;
    }

    private boolean isSavingsInterest(TransactionRequest request) {
        return request.getMovementType() == MovementType.INTEREST
                && request.getType() == TransactionType.INCOME
                && request.getAssetId() == null
                && request.getRealEstateId() == null
                && request.getTrancheId() == null;
    }

    /**
     * Pre-update snapshot of a persisted movement's linked-leg inputs, captured BEFORE the mapper
     * overwrites the row — the reverse legs must always derive from the OLD values.
     *
     * @param movementType the old movement classification
     * @param amount the old transaction amount (account currency)
     * @param originalAmount the old original amount (linked-instrument currency, nullable)
     * @param originalCurrency the old original currency (nullable)
     * @param conversionRate the old conversion rate (nullable)
     * @param date the old movement date
     */
    private record ReversibleMovement(
            Long transactionId,
            MovementType movementType,
            BigDecimal principalAmount,
            BigDecimal amount,
            BigDecimal originalAmount,
            String originalCurrency,
            BigDecimal conversionRate,
            BigDecimal valuationChange,
            LocalDate date,
            LocalDateTime recordedAt) {}

    /**
     * Builds a {@link ReversibleMovement} snapshot from a persisted transaction entity.
     *
     * @param transaction the persisted (still-old on the update path) transaction
     */
    private ReversibleMovement snapshotOf(Transaction transaction) {
        return new ReversibleMovement(
                transaction.getId(),
                transaction.getMovementType(),
                transaction.getPrincipalAmount(),
                transaction.getAmount(),
                transaction.getOriginalAmount(),
                transaction.getOriginalCurrency(),
                transaction.getConversionRate(),
                org.openfinance.util.ValuationContributions.amount(transaction),
                transaction.getDate(),
                transaction.getCreatedAt());
    }

    private void updateSaleOwnership(Transaction transaction, TransactionRequest request) {
        if (transaction.getAssetId() == null && transaction.getRealEstateId() == null) return;
        assetRepository
                .findBySaleTransactionIdAndUserId(transaction.getId(), transaction.getUserId())
                .ifPresent(
                        asset -> {
                            validateSaleUpdate(
                                    transaction,
                                    request,
                                    asset.getCurrency(),
                                    asset.getPurchaseDate());
                            asset.setSoldDate(request.getDate());
                        });
        realEstateRepository
                .findBySaleTransactionIdAndUserId(transaction.getId(), transaction.getUserId())
                .ifPresent(
                        property -> {
                            validateSaleUpdate(
                                    transaction,
                                    request,
                                    property.getCurrency(),
                                    property.getPurchaseDate());
                            property.setSoldDate(request.getDate());
                        });
    }

    private void validateSaleUpdate(
            Transaction transaction,
            TransactionRequest request,
            String currency,
            LocalDate purchaseDate) {
        if (request.getType() != TransactionType.INCOME
                || !java.util.Objects.equals(transaction.getAssetId(), request.getAssetId())
                || !java.util.Objects.equals(
                        transaction.getRealEstateId(), request.getRealEstateId())
                || request.getLiabilityId() != null
                || request.getMovementType() != null
                || request.getInvestment() != null
                || !currency.equals(request.getCurrency())
                || (purchaseDate != null && request.getDate().isBefore(purchaseDate))
                || request.getDate().isAfter(ReportingClock.today())) {
            throw new InvalidTransactionException(
                    "Keep the sale linked to its item, or delete the sale payment to restore ownership");
        }
    }

    private void reverseSaleOwnership(Transaction transaction) {
        if (transaction.getAssetId() == null && transaction.getRealEstateId() == null) return;
        assetRepository
                .findBySaleTransactionIdAndUserId(transaction.getId(), transaction.getUserId())
                .ifPresent(
                        asset -> {
                            asset.setSoldDate(null);
                            asset.setSaleTransactionId(null);
                        });
        realEstateRepository
                .findBySaleTransactionIdAndUserId(transaction.getId(), transaction.getUserId())
                .ifPresent(
                        property -> {
                            property.setSoldDate(null);
                            property.setSaleTransactionId(null);
                        });
    }

    /**
     * Reverses the liability / property balance effects of a transaction that is being deleted or
     * replaced by an update. All legs derive from the {@link ReversibleMovement} snapshot (OLD
     * values), including FX rows where the instrument-currency total is the snapshot's {@code
     * originalAmount} and the account-native splits are converted by the stored rate.
     *
     * <p>Repayments reverse their stored principal and remove their allocation rows. Account
     * drawdowns return their tranche to PLANNED only after allocated repayments have been reversed.
     * Opening debt remains part of the authoritative loan balance throughout both operations.
     *
     * @param userId the owner's ID
     * @param liabilityId the old liability link (nullable)
     * @param realEstateId the old property link (nullable)
     * @param assetId the old asset link (nullable)
     * @param trancheId the old tranche link (nullable)
     * @param old the OLD movement snapshot
     * @param reconcileTranches whether the reverse leg runs the staged-loan reconciler (delete:
     *     true, update: false)
     */
    private void reverseLinkedMovements(
            Long userId,
            Long liabilityId,
            Long realEstateId,
            Long assetId,
            Long trancheId,
            ReversibleMovement old,
            boolean reconcileTranches) {
        MovementType movementType = old.movementType();
        if (liabilityId != null) {
            Liability liability =
                    liabilityRepository
                            .findByIdAndUserId(liabilityId, userId)
                            .orElseThrow(
                                    () ->
                                            LiabilityNotFoundException.byIdAndUser(
                                                    liabilityId, userId));
            if (LoanPostingPolicy.isHistorical(liability, old.date(), old.recordedAt())) return;
            boolean converted = old.originalCurrency() != null && old.conversionRate() != null;
            BigDecimal instrumentTotal = converted ? old.originalAmount() : old.amount();
            BigDecimal delta =
                    movementType == MovementType.DISBURSEMENT
                            ? instrumentTotal.negate()
                            : old.principalAmount();

            if (movementType == MovementType.DISBURSEMENT && trancheId != null) {
                revertDisbursedTranche(userId, trancheId);
            }
            liabilityTrancheService.removeRepayment(userId, old.transactionId());
            adjustLiabilityBalance(liability, delta, reconcileTranches);
        }

        if (realEstateId != null && movementType == MovementType.CAPITAL_IMPROVEMENT) {
            realEstateService.reverseCapitalImprovement(
                    realEstateId, userId, old.valuationChange(), old.date(), old.recordedAt());
        }

        if (assetId != null && movementType == MovementType.CAPITAL_IMPROVEMENT) {
            assetService.reverseCapitalImprovement(
                    assetId, userId, old.valuationChange(), old.date(), old.recordedAt());
        }
    }

    /**
     * Reverts a tranche drawn by a DISBURSEMENT movement back to PLANNED, clearing its drawn
     * fields. A missing tranche is ignored (e.g. it was deleted independently).
     */
    private void revertDisbursedTranche(Long userId, Long trancheId) {
        liabilityTrancheRepository
                .findByIdAndUserId(trancheId, userId)
                .ifPresent(
                        tranche -> {
                            if (liabilityTrancheService.allocatedPrincipal(tranche).signum() > 0) {
                                throw new InvalidTransactionException(
                                        "Reverse allocated repayments before changing this draw");
                            }
                            tranche.setStatus(TrancheStatus.PLANNED);
                            tranche.setDrawnAmount(null);
                            tranche.setDrawnDate(null);
                            liabilityTrancheRepository.save(tranche);
                            log.info(
                                    "Tranche {} reverted to PLANNED after its DISBURSEMENT movement"
                                            + " was reversed",
                                    trancheId);
                        });
    }

    /**
     * (Re-)marks a tranche as DRAWN for a DISBURSEMENT movement: drawnAmount follows the movement
     * amount, drawnDate keeps its value once set.
     */
    private void markTrancheDrawn(
            Long userId,
            Liability liability,
            Long trancheId,
            BigDecimal amount,
            LocalDate drawnDate) {
        LiabilityTranche tranche =
                liabilityTrancheRepository
                        .findByIdAndUserId(trancheId, userId)
                        .orElseThrow(
                                () -> new InvalidTransactionException("Draw tranche not found"));
        liabilityTrancheService.draw(userId, liability, tranche, amount, drawnDate);
    }

    /**
     * Computes the principal leg of a movement from request splits: the total minus the sum of
     * split amounts that carry a categoryId, floored at zero. The arithmetic itself lives in {@link
     * PrincipalLegs} — the single shared source. Delegates to {@link #principalLegOf}.
     */
    private BigDecimal extractPrincipalLeg(BigDecimal total, List<TransactionSplitRequest> splits) {
        return principalLegOf(total, splits, null);
    }

    /**
     * Applies a signed delta to a liability's encrypted current balance, floored at zero, then
     * reconciles the staged-loan invariant (Task 7): when tranches exist, {@link
     * LiabilityTrancheService#reconcile(Liability)} re-derives the balance as
     * SUM(tranche.remaining). The reconciler may override the delta-applied intermediate, so the
     * INFO log reports the final post-reconcile balance, never the intermediate.
     */
    private void adjustLiabilityBalance(Liability liability, BigDecimal delta) {
        adjustLiabilityBalance(liability, delta, true);
    }

    /**
     * Flagged variant of {@link #adjustLiabilityBalance(Liability, BigDecimal)}: {@code
     * reconcileTranches=false} skips the staged-loan reconciler. Used solely by the update path's
     * reverse leg, where the already-persisted NEW row would make the reconciler WARN about the
     * not-yet-applied new leg (Task 7 deferred minor — double-WARN false positive).
     */
    private void adjustLiabilityBalance(
            Liability liability, BigDecimal delta, boolean reconcileTranches) {
        BigDecimal previous = parseEncryptedAmount(liability.getCurrentBalance());
        BigDecimal updated = previous.add(delta);
        if (updated.signum() < 0) {
            throw new InvalidTransactionException("Principal payment exceeds outstanding debt");
        }
        liability.setCurrentBalance(updated.toPlainString());
        if (reconcileTranches) {
            liabilityTrancheService.reconcile(liability);
        }
        liabilityRepository.save(liability);
        log.info(
                "Liability {} balance adjusted by {} from {} to {} (reconcile={})",
                liability.getId(),
                delta,
                previous.toPlainString(),
                liability.getCurrentBalance(),
                reconcileTranches);
    }

    /** Parses an encrypted BigDecimal amount string (null/blank resolves to zero). */
    private BigDecimal parseEncryptedAmount(String value) {
        if (value == null || value.isBlank()) {
            return BigDecimal.ZERO;
        }
        return new BigDecimal(value);
    }
}
