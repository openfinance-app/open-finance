package org.openfinance.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.format.DateTimeFormatter;
import java.time.temporal.ChronoUnit;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.BudgetBulkCreateResponse;
import org.openfinance.dto.BudgetHistoryEntry;
import org.openfinance.dto.BudgetHistoryResponse;
import org.openfinance.dto.BudgetProgressResponse;
import org.openfinance.dto.BudgetRequest;
import org.openfinance.dto.BudgetResponse;
import org.openfinance.dto.BudgetSuggestion;
import org.openfinance.dto.BudgetSummaryResponse;
import org.openfinance.entity.Budget;
import org.openfinance.entity.BudgetAlert;
import org.openfinance.entity.BudgetPeriod;
import org.openfinance.entity.Category;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionSplit;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.BudgetNotFoundException;
import org.openfinance.exception.CategoryNotFoundException;
import org.openfinance.mapper.BudgetMapper;
import org.openfinance.repository.BudgetAlertRepository;
import org.openfinance.repository.BudgetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.service.history.ReversibleOperation;
import org.openfinance.util.ReportingClock;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.context.MessageSource;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service layer for managing budgets and budget tracking.
 *
 * <p>This service handles business logic for budget CRUD operations, spending calculations, and
 * progress tracking, including:
 *
 * <ul>
 *   <li>Creating new budgets with encrypted amounts
 *   <li>Updating existing budgets
 *   <li>Deleting budgets
 *   <li>Retrieving budgets with decrypted data
 *   <li>Calculating budget progress (spent, remaining, percentage)
 *   <li>Generating budget summaries
 * </ul>
 *
 * <p><strong>Security Note:</strong> Budget amounts are encrypted before storing in the database
 * and decrypted when reading. The encryption key must be provided by the caller.
 *
 * <p><strong>Requirements:</strong>
 *
 * <ul>
 *   <li>REQ-2.9.1.1: Budget creation and management
 *   <li>REQ-2.9.1.2: Budget tracking and progress calculation
 *   <li>REQ-2.9.1.3: Budget reports and summaries
 *   <li>REQ-2.18: Data encryption at rest for sensitive fields
 *   <li>REQ-3.2: Authorization - Users can only access their own budgets
 * </ul>
 *
 * @see org.openfinance.entity.Budget
 * @see org.openfinance.dto.BudgetRequest
 * @see org.openfinance.dto.BudgetResponse
 * @author Open-Finance Development Team
 * @version 1.0
 * @since 2026-02-02
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class BudgetService {

    private final BudgetRepository budgetRepository;
    private final BudgetAlertRepository budgetAlertRepository;
    private final CategoryRepository categoryRepository;
    private final CurrencyRepository currencyRepository;
    private final TransactionRepository transactionRepository;
    private final TransactionSplitRepository transactionSplitRepository;
    private final BudgetMapper budgetMapper;
    private final EncryptionService encryptionService;
    private final MessageSource messageSource;
    private final OperationHistoryService operationHistoryService;
    private final SearchTokenService searchTokenService;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final ExchangeRateService exchangeRateService;
    private final ApplicationEventPublisher events;

    // Status thresholds
    private static final BigDecimal WARNING_THRESHOLD = BigDecimal.valueOf(75);
    private static final BigDecimal EXCEEDED_THRESHOLD = BigDecimal.valueOf(100);

    /**
     * Creates a new budget for the specified user.
     *
     * <p>The budget amount is encrypted before storing in the database. Validates that:
     *
     * <ul>
     *   <li>Category exists and belongs to user
     *   <li>No duplicate budget exists (same category + period)
     *   <li>Date range is valid (endDate >= startDate)
     * </ul>
     *
     * <p>Requirement REQ-2.9.1.1: Create new budget with encrypted sensitive data
     *
     * @param request the budget creation request containing budget details
     * @param userId the ID of the user creating the budget
     * @param encryptionKey the AES-256 encryption key for amount encryption
     * @return the created budget with decrypted data
     * @throws IllegalArgumentException if validation fails or parameters are null
     * @throws CategoryNotFoundException if category doesn't exist or doesn't belong to user
     */
    @ReversibleOperation(
            entity = EntityType.BUDGET,
            operation = OperationType.CREATE,
            userArgument = 1,
            idArgument = -1)
    public BudgetResponse createBudget(BudgetRequest request, Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Budget request cannot be null");
        }
        log.debug(
                "Creating budget for user {}: category={}, period={}, amount={}",
                userId,
                request.getCategoryId(),
                request.getPeriod(),
                request.getAmount());

        Category category = validateCategory(request.getCategoryId(), userId);

        // Validate no duplicate budget
        validateNoDuplicateBudget(request, userId, null);
        validateReportingCurrency(request.getCurrency(), userId);

        // Map request to entity
        Budget budget = budgetMapper.toEntity(request);
        budget.setUserId(userId);
        budget.setCurrencyId(resolveCurrencyId(budget.getCurrency()));

        // Amount handled by JPA converter

        // Save to database
        Budget savedBudget = budgetRepository.save(budget);
        createDefaultAlerts(savedBudget);
        events.publishEvent(new BudgetChanged(userId));
        indexBudgetSearchTokens(savedBudget, request.getNotes());
        log.info(
                "Budget created successfully: id={}, userId={}, category={}, period={}",
                savedBudget.getId(),
                userId,
                category.getName(),
                savedBudget.getPeriod());

        // Decrypt and return response
        BudgetResponse budgetCreateResponse = toResponseWithDecryption(savedBudget, category);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.BUDGET,
                savedBudget.getId(),
                category.getName(),
                OperationType.CREATE,
                (Object) null,
                null);

        return budgetCreateResponse;
    }

    /**
     * Updates an existing budget.
     *
     * <p>Only the budget owner can update the budget. Validates ownership, category existence, and
     * duplicate constraints.
     *
     * <p>Requirement REQ-2.9.1.1: Update existing budget
     *
     * <p>Requirement REQ-3.2: Authorization check - verify budget ownership
     *
     * @param budgetId the ID of the budget to update
     * @param request the budget update request
     * @param userId the ID of the user updating the budget (for authorization)
     * @param encryptionKey the AES-256 encryption key for amount encryption
     * @return the updated budget with decrypted data
     * @throws BudgetNotFoundException if budget not found or doesn't belong to user
     * @throws CategoryNotFoundException if category doesn't exist or doesn't belong to user
     * @throws IllegalArgumentException if validation fails or parameters are null
     */
    @ReversibleOperation(
            entity = EntityType.BUDGET,
            operation = OperationType.UPDATE,
            userArgument = 2,
            idArgument = 0)
    public BudgetResponse updateBudget(Long budgetId, BudgetRequest request, Long userId) {
        if (budgetId == null) {
            throw new IllegalArgumentException("Budget ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Budget request cannot be null");
        }
        log.debug("Updating budget {}: userId={}", budgetId, userId);

        // Fetch budget and verify ownership (Requirement 3.2: Authorization)
        Budget budget =
                budgetRepository
                        .findByIdAndUserId(budgetId, userId)
                        .orElseThrow(() -> BudgetNotFoundException.byIdAndUser(budgetId, userId));

        Category category = validateCategory(request.getCategoryId(), userId);

        // Validate no duplicate budget (exclude current budget)
        validateNoDuplicateBudget(request, userId, budgetId);
        if (!budget.getCurrency().equalsIgnoreCase(request.getCurrency())) {
            validateReportingCurrency(request.getCurrency(), userId);
        }

        // Capture snapshot before update for history
        BudgetResponse beforeSnapshot = toResponseWithDecryption(budget, category);

        // Update fields from request (only non-null fields will be copied)
        boolean preserved = preservePreviousPeriod(budget, request);
        if (!preserved
                && (!request.getStartDate().equals(budget.getStartDate())
                        || !request.getEndDate().equals(budget.getEndDate())
                        || request.getPeriod() != budget.getPeriod()
                        || !request.getCategoryId().equals(budget.getCategoryId())
                        || !request.getCurrency().equals(budget.getCurrency())
                        || request.getAmount().compareTo(new BigDecimal(budget.getAmount())) != 0
                        || !Objects.equals(request.getRollover(), budget.getRollover())
                        || !Objects.equals(request.getRecurring(), budget.getRecurring())
                        || !Objects.equals(
                                request.getRolloverOverspending(),
                                budget.getRolloverOverspending()))) {
            for (BudgetAlert alert : budgetAlertRepository.findByBudgetId(budget.getId())) {
                alert.setLastTriggered(null);
                alert.setRead(true);
                budgetAlertRepository.save(alert);
            }
        }
        budgetMapper.updateEntityFromRequest(request, budget);
        budget.setCurrencyId(resolveCurrencyId(budget.getCurrency()));

        // Amount handled by JPA converter

        // Save changes
        Budget updatedBudget = budgetRepository.save(budget);
        events.publishEvent(new BudgetChanged(userId));
        indexBudgetSearchTokens(updatedBudget, request.getNotes());
        log.info("Budget updated successfully: id={}, userId={}", budgetId, userId);

        // Decrypt and return response
        BudgetResponse budgetUpdateResponse = toResponseWithDecryption(updatedBudget, category);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.BUDGET,
                budgetId,
                category.getName(),
                OperationType.UPDATE,
                beforeSnapshot,
                null);

        return budgetUpdateResponse;
    }

    /**
     * Deletes a budget.
     *
     * <p>Hard delete - budget is permanently removed from database. Only the budget owner can
     * delete the budget.
     *
     * <p>Requirement REQ-2.9.1.1: Delete budget
     *
     * <p>Requirement REQ-3.2: Authorization check - verify budget ownership
     *
     * @param budgetId the ID of the budget to delete
     * @param userId the ID of the user deleting the budget (for authorization)
     * @throws BudgetNotFoundException if budget not found or doesn't belong to user
     * @throws IllegalArgumentException if budgetId or userId is null
     */
    @ReversibleOperation(
            entity = EntityType.BUDGET,
            operation = OperationType.DELETE,
            userArgument = 1,
            idArgument = 0)
    public void deleteBudget(Long budgetId, Long userId) {
        if (budgetId == null) {
            throw new IllegalArgumentException("Budget ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        log.debug("Deleting budget {}: userId={}", budgetId, userId);

        // Fetch budget and verify ownership (Requirement 3.2: Authorization)
        Budget budget =
                budgetRepository
                        .findByIdAndUserId(budgetId, userId)
                        .orElseThrow(() -> BudgetNotFoundException.byIdAndUser(budgetId, userId));

        BudgetResponse snapshot = toResponseWithDecryption(budget, budget.getCategory());
        String label = snapshot.getCategoryName();

        // Hard delete
        budgetAlertRepository.deleteByBudgetId(budgetId);
        budgetRepository.delete(budget);
        searchTokenService.removeEntity("BUDGET", budgetId);
        events.publishEvent(new BudgetChanged(userId));

        log.info("Budget deleted successfully: id={}, userId={}", budgetId, userId);

        // Record in operation history
        operationHistoryService.record(
                userId, EntityType.BUDGET, budgetId, label, OperationType.DELETE, snapshot, null);
    }

    /**
     * Retrieves a single budget by ID.
     *
     * <p>Only the budget owner can retrieve the budget. Amount is decrypted.
     *
     * <p>Requirement REQ-2.9.1.1: Retrieve budget details
     *
     * <p>Requirement REQ-3.2: Authorization check - verify budget ownership
     *
     * @param budgetId the ID of the budget to retrieve
     * @param userId the ID of the user retrieving the budget (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting amount
     * @return the budget with decrypted data
     * @throws BudgetNotFoundException if budget not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public BudgetResponse getBudgetById(Long budgetId, Long userId) {
        if (budgetId == null) {
            throw new IllegalArgumentException("Budget ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Retrieving budget {}: userId={}", budgetId, userId);

        // Fetch budget and verify ownership (Requirement 3.2: Authorization)
        Budget budget =
                budgetRepository
                        .findByIdAndUserId(budgetId, userId)
                        .orElseThrow(() -> BudgetNotFoundException.byIdAndUser(budgetId, userId));

        // Fetch category for denormalization
        Category category =
                categoryRepository
                        .findByIdAndUserId(budget.getCategoryId(), userId)
                        .orElseThrow(() -> new CategoryNotFoundException(budget.getCategoryId()));

        // Decrypt and return response
        return toResponseWithDecryption(budget, category);
    }

    /**
     * Retrieves all budgets for a user.
     *
     * <p>Returns all budgets regardless of period or status. Amounts are decrypted.
     *
     * <p>Requirement REQ-2.9.1.1: List all user budgets
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting amounts
     * @return list of budgets with decrypted data (may be empty)
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public List<BudgetResponse> getBudgetsByUser(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Retrieving all budgets for user {}", userId);

        List<Budget> budgets = budgetRepository.findByUserId(userId);

        log.debug("Found {} budgets for user {}", budgets.size(), userId);

        // Decrypt and map to responses
        return budgets.stream()
                .map(
                        budget -> {
                            Category category =
                                    categoryRepository
                                            .findByIdAndUserId(budget.getCategoryId(), userId)
                                            .orElseThrow(
                                                    () ->
                                                            new CategoryNotFoundException(
                                                                    budget.getCategoryId()));
                            return toResponseWithDecryption(budget, category);
                        })
                .collect(Collectors.toList());
    }

    /**
     * Retrieves all budgets for a user filtered by period.
     *
     * <p>Returns budgets matching the specified period type (WEEKLY, MONTHLY, etc.). Amounts are
     * decrypted.
     *
     * <p>Requirement REQ-2.9.1.1: Filter budgets by period
     *
     * @param userId the ID of the user
     * @param period the budget period to filter by
     * @param encryptionKey the AES-256 encryption key for decrypting amounts
     * @return list of budgets with decrypted data (may be empty)
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public List<BudgetResponse> getBudgetsByPeriod(Long userId, BudgetPeriod period) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (period == null) {
            throw new IllegalArgumentException("Period cannot be null");
        }
        log.debug("Retrieving budgets for user {} with period {}", userId, period);

        List<Budget> budgets = budgetRepository.findByUserIdAndPeriod(userId, period);

        log.debug("Found {} budgets for user {} with period {}", budgets.size(), userId, period);

        // Decrypt and map to responses
        return budgets.stream()
                .map(
                        budget -> {
                            Category category =
                                    categoryRepository
                                            .findByIdAndUserId(budget.getCategoryId(), userId)
                                            .orElseThrow(
                                                    () ->
                                                            new CategoryNotFoundException(
                                                                    budget.getCategoryId()));
                            return toResponseWithDecryption(budget, category);
                        })
                .collect(Collectors.toList());
    }

    /**
     * Calculates budget progress for a specific budget.
     *
     * <p>Calculates:
     *
     * <ul>
     *   <li>Amount spent (from transactions in category during budget period)
     *   <li>Remaining amount (budgeted - spent)
     *   <li>Percentage spent ((spent / budgeted) × 100)
     *   <li>Days remaining in period
     *   <li>Status (ON_TRACK, WARNING, EXCEEDED)
     * </ul>
     *
     * <p>Requirement REQ-2.9.1.2: Budget tracking with spent/remaining calculations
     *
     * @param budgetId the ID of the budget to track
     * @param userId the ID of the user (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting amounts
     * @return budget progress details
     * @throws BudgetNotFoundException if budget not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    // Missing FX quotes must not mark a caller's financial write rollback-only during alert checks.
    @Transactional(readOnly = true, noRollbackFor = IllegalStateException.class)
    public BudgetProgressResponse calculateBudgetProgress(Long budgetId, Long userId) {
        if (budgetId == null) {
            throw new IllegalArgumentException("Budget ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Calculating budget progress for budget {}: userId={}", budgetId, userId);

        // Fetch budget and verify ownership
        Budget budget =
                budgetRepository
                        .findByIdAndUserId(budgetId, userId)
                        .orElseThrow(() -> BudgetNotFoundException.byIdAndUser(budgetId, userId));

        // Fetch category
        Category category =
                categoryRepository
                        .findByIdAndUserId(budget.getCategoryId(), userId)
                        .orElseThrow(() -> new CategoryNotFoundException(budget.getCategoryId()));

        List<BudgetHistoryEntry> entries = budgetEntries(budget, category, rolloverAmount(budget));
        LocalDate today = ReportingClock.today();
        BudgetHistoryEntry selected = entries.get(entries.size() - 1);
        for (BudgetHistoryEntry entry : entries) {
            if (!today.isAfter(entry.getPeriodEnd())) {
                selected = entry;
                break;
            }
        }
        return BudgetProgressResponse.builder()
                .budgetId(budget.getId())
                .categoryName(getDecryptedCategoryName(category))
                .budgeted(selected.getAvailable())
                .allowance(selected.getBudgeted())
                .carryover(selected.getCarryover())
                .recurring(budget.getRecurring())
                .spent(selected.getSpent())
                .remaining(selected.getRemaining())
                .percentageSpent(selected.getPercentageSpent())
                .currency(budget.getCurrency())
                .period(budget.getPeriod())
                .startDate(selected.getPeriodStart())
                .endDate(selected.getPeriodEnd())
                .daysRemaining((int) ChronoUnit.DAYS.between(today, selected.getPeriodEnd()))
                .status(selected.getStatus())
                .build();
    }

    /**
     * Generates a budget summary for all budgets of a specific period.
     *
     * <p>Aggregates statistics across all budgets:
     *
     * <ul>
     *   <li>Total budgeted amount
     *   <li>Total spent amount
     *   <li>Total remaining amount
     *   <li>Average percentage spent
     *   <li>Individual budget progress details
     * </ul>
     *
     * <p>Requirement REQ-2.9.1.3: Budget reports with aggregate statistics
     *
     * @param userId the ID of the user
     * @param period the budget period to summarize
     * @param encryptionKey the AES-256 encryption key for decrypting amounts
     * @return budget summary with aggregate statistics
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public BudgetSummaryResponse getBudgetSummary(Long userId, BudgetPeriod period) {
        return getBudgetSummary(userId, period, false);
    }

    @Transactional(readOnly = true)
    public BudgetSummaryResponse getBudgetSummary(
            Long userId, BudgetPeriod period, boolean activeOnly) {
        if (period == null) throw new IllegalArgumentException("Period cannot be null");
        if (userId == null) throw new IllegalArgumentException("User ID cannot be null");
        return summarizeBudgets(
                budgetRepository.findByUserIdAndPeriod(userId, period), userId, period, activeOnly);
    }

    /**
     * Generates a combined budget summary across ALL period types for a user.
     *
     * <p>Returns progress for every budget regardless of period type (WEEKLY, MONTHLY, QUARTERLY,
     * YEARLY). Used by the Budget UI when no period filter is selected so that yearly budgets (and
     * others) are not silently omitted.
     *
     * <p>Requirement REQ-2.9.1.3: Budget reports — show all periods
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting amounts
     * @return budget summary covering all period types
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public BudgetSummaryResponse getAllBudgetsSummary(Long userId) {
        return getAllBudgetsSummary(userId, false);
    }

    @Transactional(readOnly = true)
    public BudgetSummaryResponse getAllBudgetsSummary(Long userId, boolean activeOnly) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Generating all-period budget summary for user {}", userId);

        List<Budget> budgets = budgetRepository.findByUserId(userId);
        return summarizeBudgets(budgets, userId, null, activeOnly);
    }

    private BudgetSummaryResponse summarizeBudgets(
            List<Budget> budgets, Long userId, BudgetPeriod period, boolean activeOnly) {
        if (activeOnly) {
            LocalDate today = ReportingClock.today();
            budgets =
                    budgets.stream()
                            .filter(
                                    budget ->
                                            !today.isBefore(budget.getStartDate())
                                                    && !today.isAfter(budget.getEndDate()))
                            .toList();
        }

        if (budgets.isEmpty()) {
            return BudgetSummaryResponse.builder()
                    .period(period)
                    .totalBudgets(0)
                    .activeBudgets(0)
                    .totalBudgeted(BigDecimal.ZERO)
                    .totalSpent(BigDecimal.ZERO)
                    .totalRemaining(BigDecimal.ZERO)
                    .averageSpentPercentage(BigDecimal.ZERO)
                    .budgets(List.of())
                    .currency(defaultCurrencyProvider.resolveForUser(userId))
                    .build();
        }

        List<BudgetProgressResponse> progressList =
                budgets.stream()
                        .map(budget -> calculateBudgetProgress(budget.getId(), userId))
                        .map(progress -> convertSummaryProgress(progress, userId))
                        .collect(Collectors.toList());

        BigDecimal totalBudgeted =
                progressList.stream()
                        .map(BudgetProgressResponse::getBudgeted)
                        .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal totalSpent =
                progressList.stream()
                        .map(BudgetProgressResponse::getSpent)
                        .reduce(BigDecimal.ZERO, BigDecimal::add);
        BigDecimal totalRemaining = totalBudgeted.subtract(totalSpent);
        BigDecimal averageSpentPercentage = BigDecimal.ZERO;
        if (!progressList.isEmpty()) {
            BigDecimal sumPct =
                    progressList.stream()
                            .map(BudgetProgressResponse::getPercentageSpent)
                            .filter(Objects::nonNull)
                            .reduce(BigDecimal.ZERO, BigDecimal::add);
            averageSpentPercentage =
                    sumPct.divide(
                            BigDecimal.valueOf(
                                    Math.max(
                                            1,
                                            progressList.stream()
                                                    .filter(p -> p.getPercentageSpent() != null)
                                                    .count())),
                            2,
                            RoundingMode.HALF_UP);
        }
        LocalDate today = ReportingClock.today();
        int activeBudgets =
                (int)
                        budgets.stream()
                                .filter(
                                        b ->
                                                !today.isBefore(b.getStartDate())
                                                        && !today.isAfter(b.getEndDate()))
                                .count();
        String currency = defaultCurrencyProvider.resolveForUser(userId);

        log.debug(
                "All-period budget summary generated: totalBudgets={}, totalSpent={}",
                budgets.size(),
                totalSpent);

        return BudgetSummaryResponse.builder()
                .period(period)
                .totalBudgets(budgets.size())
                .activeBudgets(activeBudgets)
                .totalBudgeted(totalBudgeted)
                .totalSpent(totalSpent)
                .totalRemaining(totalRemaining)
                .averageSpentPercentage(averageSpentPercentage)
                .budgets(progressList)
                .currency(currency)
                .build();
    }

    /** New allowances and incoming carry are separate; carry is never counted twice. */
    @Transactional(readOnly = true)
    public BudgetHistoryResponse getBudgetHistory(Long budgetId, Long userId) {
        if (budgetId == null) throw new IllegalArgumentException("Budget ID cannot be null");
        if (userId == null) throw new IllegalArgumentException("User ID cannot be null");
        Budget budget =
                budgetRepository
                        .findByIdAndUserId(budgetId, userId)
                        .orElseThrow(() -> BudgetNotFoundException.byIdAndUser(budgetId, userId));
        Category category = validateCategory(budget.getCategoryId(), userId);
        BigDecimal initialCarry = rolloverAmount(budget);
        List<BudgetHistoryEntry> entries = budgetEntries(budget, category, initialCarry);
        return BudgetHistoryResponse.builder()
                .budgetId(budget.getId())
                .categoryName(getDecryptedCategoryName(category))
                .amount(new BigDecimal(budget.getAmount()))
                .currency(budget.getCurrency())
                .period(budget.getPeriod())
                .startDate(budget.getStartDate())
                .endDate(budget.getEndDate())
                .history(entries)
                .initialCarryover(initialCarry)
                .totalSpent(
                        entries.stream()
                                .map(BudgetHistoryEntry::getSpent)
                                .reduce(BigDecimal.ZERO, BigDecimal::add))
                .totalBudgeted(
                        entries.stream()
                                .map(BudgetHistoryEntry::getBudgeted)
                                .reduce(BigDecimal.ZERO, BigDecimal::add))
                .build();
    }

    private List<BudgetHistoryEntry> budgetEntries(
            Budget budget, Category category, BigDecimal initialCarry) {
        List<BudgetHistoryEntry> entries = new ArrayList<>();
        BigDecimal carry = initialCarry;
        LocalDate today = ReportingClock.today();
        for (BudgetSchedule.Window window : BudgetSchedule.windows(budget)) {
            boolean future = window.start().isAfter(today);
            if (future) carry = BigDecimal.ZERO;
            BigDecimal spent =
                    future
                            ? BigDecimal.ZERO
                            : calculateSpentAmount(
                                    category,
                                    window.start(),
                                    window.end().isAfter(today) ? today : window.end(),
                                    budget.getUserId(),
                                    budget.getCurrency());
            BigDecimal available = window.allowance().add(carry);
            BigDecimal remaining = available.subtract(spent);
            BigDecimal percentage = budgetPercentage(available, spent, remaining);
            entries.add(
                    BudgetHistoryEntry.builder()
                            .label(
                                    formatPeriodLabel(
                                            budget.getPeriod(), window.start(), window.end()))
                            .periodStart(window.start())
                            .periodEnd(window.end())
                            .budgeted(window.allowance())
                            .carryover(carry)
                            .available(available)
                            .spent(spent)
                            .remaining(remaining)
                            .percentageSpent(percentage)
                            .status(
                                    remaining.signum() < 0
                                            ? "EXCEEDED"
                                            : determineStatus(percentage))
                            .future(future)
                            .build());
            carry = BudgetSchedule.carry(budget, remaining);
        }
        return entries;
    }

    private BigDecimal budgetPercentage(
            BigDecimal available, BigDecimal spent, BigDecimal remaining) {
        if (available.signum() <= 0) {
            // A percentage is undefined when there is no positive allowance.
            return remaining.signum() < 0 ? null : BigDecimal.ZERO;
        }
        return spent.divide(available, 4, RoundingMode.HALF_UP)
                .multiply(BigDecimal.valueOf(100))
                .setScale(2, RoundingMode.HALF_UP);
    }

    /**
     * Analyses past net spending to generate budget suggestions per category.
     *
     * <p>The method:
     *
     * <ol>
     *   <li>Determines the analysis window: [{@code today - lookbackMonths}, {@code today}].
     *   <li>Enumerates the categories to analyse — either those in {@code categoryIds} (when
     *       provided) or all categories returned by {@link CategoryRepository#findByUserId}.
     *   <li>For each category, splits the window into sub-periods matching {@code period} and sums
     *       net outflow per sub-period (reuses {@link #calculateSpentAmount}).
     *   <li>Computes the arithmetic average across non-empty sub-periods and rounds up (ceiling) to
     *       the nearest whole unit.
     *   <li>Sets {@code hasExistingBudget = true} when a budget already exists for the category +
     *       period combination.
     *   <li>Skips categories with zero transactions in the window.
     * </ol>
     *
     * <p>Requirement REQ-2.9.1.5: Automatic budget creation from transaction history analysis
     *
     * @param userId the authenticated user's ID
     * @param period the target budget period (WEEKLY / MONTHLY / QUARTERLY / YEARLY)
     * @param lookbackMonths number of months to scan (1–24)
     * @param categoryIds restrict analysis to these category IDs; pass {@code null} to analyse ALL
     *     categories
     * @return ordered list of suggestions (one per qualifying category)
     * @throws IllegalArgumentException if userId or period is null
     */
    @Transactional(readOnly = true)
    public List<BudgetSuggestion> analyzeCategorySpending(
            Long userId, BudgetPeriod period, int lookbackMonths, List<Long> categoryIds) {
        return analyzeCategorySpending(userId, period, lookbackMonths, categoryIds, null);
    }

    /** Converts each expense at its posting date before averaging in the requested currency. */
    @Transactional(readOnly = true)
    public List<BudgetSuggestion> analyzeCategorySpending(
            Long userId,
            BudgetPeriod period,
            int lookbackMonths,
            List<Long> categoryIds,
            String currency) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (period == null) {
            throw new IllegalArgumentException("Period cannot be null");
        }
        log.debug(
                "Analyzing category spending: userId={}, period={}, lookbackMonths={}",
                userId,
                period,
                lookbackMonths);

        LocalDate endDate = ReportingClock.today();
        LocalDate startDate = endDate.minusMonths(lookbackMonths);

        // Determine which categories to analyse
        List<Category> categories;
        if (categoryIds != null && !categoryIds.isEmpty()) {
            categories =
                    categoryIds.stream()
                            .map(
                                    id ->
                                            categoryRepository
                                                    .findByIdAndUserId(id, userId)
                                                    .orElse(null))
                            .filter(Objects::nonNull)
                            .collect(Collectors.toList());
        } else {
            categories = categoryRepository.findByUserId(userId);
        }

        List<BudgetSuggestion> suggestions = new ArrayList<>();

        String suggestionCurrency =
                currency == null || currency.isBlank()
                        ? defaultCurrencyProvider.resolveForUser(userId)
                        : currency.strip().toUpperCase(Locale.ROOT);

        for (Category category : categories) {
            // Split window into sub-periods matching the target budget period
            List<LocalDate[]> windows = buildSubPeriodWindows(period, startDate, endDate);

            BigDecimal totalSpent = BigDecimal.ZERO;
            int filledWindows = 0;
            int totalTxCount = 0;

            for (LocalDate[] window : windows) {
                List<Long> catIds = getCategoryAndSubcategoryIds(category);
                List<Transaction> txList =
                        transactionRepository.findByCategoryIdInAndDateRange(
                                catIds, window[0], window[1], userId);

                BigDecimal windowSpent =
                        txList.stream()
                                .filter(this::isBudgetActivity)
                                .map(
                                        t ->
                                                budgetAmount(
                                                        netOutflow(t.getAmount(), t),
                                                        t.getCurrency(),
                                                        suggestionCurrency,
                                                        t.getDate()))
                                .reduce(BigDecimal.ZERO, BigDecimal::add);

                int windowTxCount = (int) txList.stream().filter(this::isBudgetActivity).count();

                // Also include split transaction amounts for these categories
                List<TransactionSplit> splits =
                        transactionSplitRepository.findByCategoryIdInAndDateRange(
                                catIds, window[0], window[1], userId);
                BigDecimal splitSpent =
                        splits.stream()
                                .filter(s -> s.getAmount() != null)
                                .map(split -> splitBudgetAmount(split, suggestionCurrency))
                                .reduce(BigDecimal.ZERO, BigDecimal::add);
                windowSpent = windowSpent.add(splitSpent);

                // Also include count of split transactions
                Long splitTxCount =
                        transactionSplitRepository
                                .countUniqueTransactionsByCategoryIdInAndDateRange(
                                        catIds, window[0], window[1], userId);
                if (splitTxCount != null) {
                    windowTxCount += splitTxCount.intValue();
                }

                if (windowTxCount > 0) {
                    totalSpent = totalSpent.add(windowSpent);
                    filledWindows++;
                    totalTxCount += windowTxCount;
                }
            }

            // Skip categories with no transactions in the lookback window
            if (totalTxCount == 0 || totalSpent.signum() <= 0) {
                continue;
            }

            // Average per non-empty sub-period, then ceiling-round to nearest whole unit
            BigDecimal averageSpent =
                    totalSpent.divide(
                            BigDecimal.valueOf(filledWindows),
                            org.openfinance.util.MoneyPrecision.CALCULATION_SCALE,
                            RoundingMode.HALF_UP);
            BigDecimal suggestedAmount = averageSpent.setScale(0, RoundingMode.CEILING);

            // Check for existing budget using COUNT-based exists query (REQ-2.9.1.5: flag
            // hasExistingBudget).
            // existsByUserIdAndCategoryIdAndPeriod uses COUNT so it is safe even when
            // duplicate rows
            // exist in the database; findByUserIdAndCategoryIdAndPeriod would throw
            // IncorrectResultSizeDataAccessException in that case.
            boolean hasExistingBudget =
                    budgetRepository.existsByUserIdAndCategoryIdAndPeriod(
                            userId, category.getId(), period);

            suggestions.add(
                    BudgetSuggestion.builder()
                            .categoryId(category.getId())
                            .categoryName(getDecryptedCategoryName(category))
                            .suggestedAmount(suggestedAmount)
                            .averageSpent(averageSpent)
                            .transactionCount(totalTxCount)
                            .period(period)
                            .currency(suggestionCurrency)
                            .startDate(startDate)
                            .endDate(endDate)
                            .hasExistingBudget(hasExistingBudget)
                            .build());
        }

        log.debug(
                "Spending analysis complete: userId={}, suggestions={}",
                userId,
                suggestions.size());
        return suggestions;
    }

    /**
     * Bulk-creates multiple budgets in a single transaction-safe operation.
     *
     * <p>Each {@link BudgetRequest} in the list is processed independently:
     *
     * <ul>
     *   <li>Successful creations are collected into {@link BudgetBulkCreateResponse#getCreated()}.
     *   <li>{@link IllegalStateException} (duplicate category+period) increments {@link
     *       BudgetBulkCreateResponse#getSkippedCount()} without surfacing an error.
     *   <li>Any other exception adds a human-readable message to {@link
     *       BudgetBulkCreateResponse#getErrors()}.
     * </ul>
     *
     * <p>Requirement REQ-2.9.1.5: Bulk budget creation from user-confirmed suggestions
     *
     * @param userId the authenticated user's ID
     * @param requests the list of budget creation requests to process
     * @param encryptionKey the AES-256 encryption key for encrypting amounts
     * @return response summarising created, skipped, and error counts
     * @throws IllegalArgumentException if userId, requests, or encryptionKey is null
     */
    @ReversibleOperation(
            entity = EntityType.BUDGET,
            operation = OperationType.CREATE,
            userArgument = 0,
            idArgument = -1)
    public BudgetBulkCreateResponse bulkCreateBudgets(Long userId, List<BudgetRequest> requests) {

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (requests == null) {
            throw new IllegalArgumentException("Requests list cannot be null");
        }
        log.debug("Bulk-creating {} budgets for userId={}", requests.size(), userId);

        List<BudgetResponse> created = new ArrayList<>();
        List<String> errors = new ArrayList<>();
        int skippedCount = 0;

        for (BudgetRequest request : requests) {
            try {
                BudgetResponse response = createBudget(request, userId);
                created.add(response);
            } catch (IllegalStateException e) {
                // Duplicate budget (same category + period) — skip silently
                log.debug(
                        "Skipping duplicate budget for category={}, period={}: {}",
                        request.getCategoryId(),
                        request.getPeriod(),
                        e.getMessage());
                skippedCount++;
            } catch (Exception e) {
                log.warn(
                        "Failed to create budget for category={}, period={}: {}",
                        request.getCategoryId(),
                        request.getPeriod(),
                        e.getMessage());
                errors.add(
                        String.format(
                                "Category %d (%s): %s",
                                request.getCategoryId(), request.getPeriod(), e.getMessage()));
            }
        }

        log.info(
                "Bulk create complete: created={}, skipped={}, errors={}",
                created.size(),
                skippedCount,
                errors.size());

        return BudgetBulkCreateResponse.builder()
                .created(created)
                .successCount(created.size())
                .skippedCount(skippedCount)
                .errors(errors)
                .build();
    }

    // ========== PRIVATE HELPER METHODS ==========

    /** Recursively collects the ID of the given category and all its subcategories. */
    private List<Long> getCategoryAndSubcategoryIds(Category category) {
        java.util.Set<Long> ids = new java.util.LinkedHashSet<>();
        java.util.ArrayDeque<Category> pending = new java.util.ArrayDeque<>();
        pending.add(category);
        while (!pending.isEmpty()) {
            Category next = pending.removeFirst();
            if (ids.add(next.getId()) && next.getSubcategories() != null) {
                pending.addAll(next.getSubcategories());
            }
        }
        return new ArrayList<>(ids);
    }

    /**
     * Calculates the total amount spent in a category (and its subcategories) during a date range.
     *
     * <p>Nets incoming credits against outgoing transactions in the specified category (and
     * subcategories) between startDate and endDate (inclusive).
     *
     * <p>Requirement REQ-2.9.1.2: Calculate spent amount from transactions
     *
     * @param category the root category mapping to transactions
     * @param startDate the start date (inclusive)
     * @param endDate the end date (inclusive)
     * @param userId the user ID (for security/isolation)
     * @return net outflow (negative when incoming credits exceed expenses)
     */
    private BigDecimal calculateSpentAmount(
            Category category,
            LocalDate startDate,
            LocalDate endDate,
            Long userId,
            String currency) {
        List<Long> categoryIds = getCategoryAndSubcategoryIds(category);
        List<Transaction> transactions =
                transactionRepository.findByCategoryIdInAndDateRange(
                        categoryIds, startDate, endDate, userId);

        BigDecimal mainSpent =
                transactions.stream()
                        .filter(this::isBudgetActivity)
                        .map(
                                t ->
                                        budgetAmount(
                                                netOutflow(t.getAmount(), t),
                                                t.getCurrency(),
                                                currency,
                                                t.getDate()))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        // REQUIREMENT: Include split transactions that match the category
        List<TransactionSplit> splits =
                transactionSplitRepository.findByCategoryIdInAndDateRange(
                        categoryIds, startDate, endDate, userId);
        BigDecimal splitSpent =
                splits.stream()
                        .filter(s -> s.getAmount() != null)
                        .map(split -> splitBudgetAmount(split, currency))
                        .reduce(BigDecimal.ZERO, BigDecimal::add);

        return mainSpent.add(splitSpent);
    }

    private BigDecimal splitBudgetAmount(TransactionSplit split, String currency) {
        Transaction parent = split.getTransaction();
        if (parent == null)
            parent = transactionRepository.findById(split.getTransactionId()).orElseThrow();
        if (split.isTransfer() || !isBudgetActivity(parent)) return BigDecimal.ZERO;
        return budgetAmount(
                split.directionOr(parent.getType()) == TransactionType.INCOME
                        ? split.getAmount().negate()
                        : split.getAmount(),
                parent.getCurrency(),
                currency,
                parent.getDate());
    }

    private boolean isBudgetActivity(Transaction transaction) {
        return !Boolean.TRUE.equals(transaction.getIsDeleted())
                && transaction.isCashMovement()
                && transaction.getTransferId() == null
                && (transaction.getType() == TransactionType.INCOME
                        || transaction.getType() == TransactionType.EXPENSE);
    }

    private BigDecimal netOutflow(BigDecimal amount, Transaction transaction) {
        if (!isBudgetActivity(transaction)) return BigDecimal.ZERO;
        return transaction.getType() == TransactionType.INCOME ? amount.negate() : amount;
    }

    private void createDefaultAlerts(Budget budget) {
        budgetAlertRepository.saveAll(
                List.of(75, 90, 100).stream()
                        .map(
                                threshold ->
                                        BudgetAlert.builder()
                                                .budget(budget)
                                                .threshold(BigDecimal.valueOf(threshold))
                                                .isEnabled(true)
                                                .isRead(true)
                                                .build())
                        .toList());
    }

    private BigDecimal budgetAmount(
            BigDecimal amount, String source, String target, LocalDate date) {
        if (source == null || target == null || source.equalsIgnoreCase(target)) return amount;
        return exchangeRateService.convert(amount, source, target, date);
    }

    /**
     * Determines budget status based on percentage spent.
     *
     * <p>Status thresholds:
     *
     * <ul>
     *   <li>ON_TRACK: Less than 75% spent (green)
     *   <li>WARNING: 75-100% spent (yellow)
     *   <li>EXCEEDED: Over 100% spent (red)
     * </ul>
     *
     * <p>Requirement REQ-2.9.1.2: Visual indicators based on spending thresholds
     *
     * @param percentageSpent the percentage of budget spent
     * @return status string ("ON_TRACK", "WARNING", or "EXCEEDED")
     */
    private String determineStatus(BigDecimal percentageSpent) {
        if (percentageSpent.compareTo(EXCEEDED_THRESHOLD) >= 0) {
            return "EXCEEDED";
        } else if (percentageSpent.compareTo(WARNING_THRESHOLD) >= 0) {
            return "WARNING";
        } else {
            return "ON_TRACK";
        }
    }

    /**
     * Validates that a category exists and belongs to the user.
     *
     * <p>Requirement REQ-3.2: Authorization - verify category ownership
     *
     * @param categoryId the category ID to validate
     * @param userId the user ID
     * @return the Category entity if valid
     * @throws CategoryNotFoundException if category doesn't exist or doesn't belong to user
     */
    private Category validateCategory(Long categoryId, Long userId) {
        Category category =
                categoryRepository
                        .findByIdAndUserId(categoryId, userId)
                        .orElseThrow(
                                () ->
                                        new CategoryNotFoundException(
                                                String.format(
                                                        "Category not found with id: %d for user: %d",
                                                        categoryId, userId)));
        return category;
    }

    /**
     * Validates that no duplicate budget exists.
     *
     * <p>Prevents creating multiple budgets for the same category and period. Excludes the current
     * budget when updating (if excludeBudgetId is provided).
     *
     * <p>Requirement REQ-2.9.1.1: Prevent duplicate budgets
     *
     * @param categoryId the category ID
     * @param period the budget period
     * @param userId the user ID
     * @param excludeBudgetId the budget ID to exclude (for updates), or null
     * @throws IllegalStateException if duplicate budget exists
     */
    private void validateNoDuplicateBudget(
            BudgetRequest request, Long userId, Long excludeBudgetId) {
        boolean overlaps =
                budgetRepository.findByUserIdAndCategoryId(userId, request.getCategoryId()).stream()
                        .filter(b -> b.getPeriod() == request.getPeriod())
                        .filter(b -> !java.util.Objects.equals(b.getId(), excludeBudgetId))
                        .anyMatch(
                                b ->
                                        !b.getEndDate().isBefore(request.getStartDate())
                                                && !b.getStartDate().isAfter(request.getEndDate()));
        if (overlaps)
            throw new IllegalStateException(
                    "Budget already exists for this category and date interval");
    }

    private BigDecimal rolloverAmount(Budget current) {
        List<Budget> periods =
                budgetRepository
                        .findByUserIdAndCategoryId(current.getUserId(), current.getCategoryId())
                        .stream()
                        .filter(
                                b ->
                                        b.getPeriod() == current.getPeriod()
                                                && b.getEndDate().isBefore(current.getStartDate()))
                        .sorted(java.util.Comparator.comparing(Budget::getStartDate))
                        .toList();
        BigDecimal carry = BigDecimal.ZERO;
        Budget previous = null;
        for (Budget period : periods) {
            if (previous == null
                    || !previous.getEndDate().plusDays(1).equals(period.getStartDate())) {
                carry = BigDecimal.ZERO;
            } else if (carry.signum() != 0
                    && !previous.getCurrency().equals(period.getCurrency())) {
                carry =
                        exchangeRateService.convert(
                                carry,
                                previous.getCurrency(),
                                period.getCurrency(),
                                previous.getEndDate());
            }
            Category category =
                    categoryRepository
                            .findByIdAndUserId(period.getCategoryId(), current.getUserId())
                            .orElseThrow();
            List<BudgetHistoryEntry> entries = budgetEntries(period, category, carry);
            carry = BudgetSchedule.carry(period, entries.get(entries.size() - 1).getRemaining());
            previous = period;
        }
        if (previous == null || !previous.getEndDate().plusDays(1).equals(current.getStartDate()))
            return BigDecimal.ZERO;
        return previous.getCurrency().equals(current.getCurrency())
                ? carry
                : exchangeRateService.convert(
                        carry,
                        previous.getCurrency(),
                        current.getCurrency(),
                        previous.getEndDate());
    }

    private boolean preservePreviousPeriod(Budget budget, BudgetRequest request) {
        if (!request.getCategoryId().equals(budget.getCategoryId())
                || request.getPeriod() != budget.getPeriod()
                || !request.getStartDate().isAfter(budget.getEndDate())) return false;
        Budget archived =
                budgetRepository.save(
                        Budget.builder()
                                .userId(budget.getUserId())
                                .categoryId(budget.getCategoryId())
                                .amount(budget.getAmount())
                                .currency(budget.getCurrency())
                                .currencyId(budget.getCurrencyId())
                                .period(budget.getPeriod())
                                .startDate(budget.getStartDate())
                                .endDate(budget.getEndDate())
                                .rollover(budget.getRollover())
                                .recurring(budget.getRecurring())
                                .rolloverOverspending(budget.getRolloverOverspending())
                                .notes(budget.getNotes())
                                .build());
        List<BudgetAlert> priorAlerts = budgetAlertRepository.findByBudgetId(budget.getId());
        for (BudgetAlert alert : priorAlerts) {
            alert.setBudget(archived);
            budgetAlertRepository.save(alert);
        }
        // Release the original budget/threshold unique keys before copying configurations.
        budgetAlertRepository.flush();
        for (BudgetAlert alert : priorAlerts) {
            budgetAlertRepository.save(
                    BudgetAlert.builder()
                            .budget(budget)
                            .threshold(alert.getThreshold())
                            .isEnabled(alert.isEnabled())
                            .isRead(true)
                            .build());
        }
        return true;
    }

    /**
     * Returns the display name for a category, decrypting if the category is user-created. System
     * categories have plain-text names; user categories have encrypted names.
     *
     * @param category the category entity
     * @param encryptionKey the AES-256 encryption key
     * @return the plain-text category name
     */
    private String getDecryptedCategoryName(Category category) {
        if (Boolean.TRUE.equals(category.getIsSystem())) {
            return (category.getNameKey() != null)
                    ? messageSource.getMessage(
                            category.getNameKey(),
                            null,
                            category.getName(),
                            LocaleContextHolder.getLocale())
                    : category.getName();
        }
        try {
            return category.getName();
        } catch (Exception e) {
            log.warn(
                    "Failed to decrypt category name for category {}: {}",
                    category.getId(),
                    e.getMessage());
            return category.getName();
        }
    }

    /**
     * Helper method to decrypt amount and map Budget to BudgetResponse DTO.
     *
     * @param budget the budget entity with encrypted amount
     * @param category the category entity for denormalization
     * @param encryptionKey the encryption key for decryption
     * @return the budget response with decrypted amount and category details
     */
    private BudgetResponse toResponseWithDecryption(Budget budget, Category category) {
        // Amount already decrypted by JPA converter
        String decryptedAmount;
        try {
            decryptedAmount = budget.getAmount();
        } catch (Exception e) {
            log.warn(
                    "Failed to decrypt budget amount for budget {}: {} - treating stored value as plaintext",
                    budget.getId(),
                    e.getMessage());
            decryptedAmount = budget.getAmount();
        }

        // Safely parse to BigDecimal
        BigDecimal amountValue;
        if (decryptedAmount == null || decryptedAmount.isBlank()) {
            amountValue = BigDecimal.ZERO;
        } else {
            try {
                amountValue = new BigDecimal(decryptedAmount);
            } catch (NumberFormatException nfe) {
                log.warn(
                        "Stored budget amount for budget {} is not a valid number: '{}' - defaulting to 0",
                        budget.getId(),
                        decryptedAmount);
                amountValue = BigDecimal.ZERO;
            }
        }

        // Create response with decrypted/parsed data
        BudgetResponse response = budgetMapper.toResponse(budget);
        response.setAmount(amountValue);
        response.setCategoryName(getDecryptedCategoryName(category));

        return response;
    }

    /**
     * Splits a budget date range into sub-period windows matching the budget's period type.
     *
     * <p>Each returned array contains exactly two elements: {@code [periodStart, periodEnd]}.
     * Periods are non-overlapping and cover the entire [startDate, endDate] range.
     *
     * @param period the budget period type
     * @param startDate the start of the overall budget range (inclusive)
     * @param endDate the end of the overall budget range (inclusive)
     * @return ordered list of sub-period date ranges
     */
    private List<LocalDate[]> buildSubPeriodWindows(
            BudgetPeriod period, LocalDate startDate, LocalDate endDate) {
        List<LocalDate[]> windows = new ArrayList<>();
        LocalDate cursor = startDate;

        while (!cursor.isAfter(endDate)) {
            LocalDate windowEnd;
            switch (period) {
                case WEEKLY:
                    // 7-day window
                    windowEnd = cursor.plusDays(6);
                    break;
                case MONTHLY:
                    // Calendar-month window: advance to end of current month
                    windowEnd = cursor.withDayOfMonth(cursor.lengthOfMonth());
                    break;
                case QUARTERLY:
                    // 3-month window aligned to the cursor month
                    windowEnd = cursor.plusMonths(3).minusDays(1);
                    break;
                case YEARLY:
                    // 1-year window
                    windowEnd = cursor.plusYears(1).minusDays(1);
                    break;
                default:
                    windowEnd = endDate;
            }

            // Clamp to overall end date
            if (windowEnd.isAfter(endDate)) {
                windowEnd = endDate;
            }

            windows.add(new LocalDate[] {cursor, windowEnd});

            // Advance cursor to next window start
            cursor = windowEnd.plusDays(1);
        }

        return windows;
    }

    /**
     * Produces a human-readable label for a sub-period.
     *
     * <p>Examples: "Jan 2024", "Feb 2024", "Week of 01 Jan", "Q1 2024"
     *
     * @param period the budget period type
     * @param periodStart the start of the sub-period
     * @param periodEnd the end of the sub-period
     * @return human-readable label
     */
    private String formatPeriodLabel(
            BudgetPeriod period, LocalDate periodStart, LocalDate periodEnd) {
        Locale locale = LocaleContextHolder.getLocale();
        switch (period) {
            case WEEKLY:
                String weekDate = periodStart.format(DateTimeFormatter.ofPattern("dd MMM", locale));
                return messageSource.getMessage(
                        "budget.period.weekOf",
                        new Object[] {weekDate},
                        "Week of " + weekDate,
                        locale);
            case MONTHLY:
                return periodStart.format(DateTimeFormatter.ofPattern("MMM yyyy", locale));
            case QUARTERLY:
                int quarter = (periodStart.getMonthValue() - 1) / 3 + 1;
                return "Q" + quarter + " " + periodStart.getYear();
            case YEARLY:
                return String.valueOf(periodStart.getYear());
            default:
                return periodStart + " – " + periodEnd;
        }
    }

    private Long resolveCurrencyId(String currencyCode) {
        if (currencyCode == null || currencyCode.isBlank()) return null;
        return currencyRepository
                .findByCode(currencyCode)
                .map(org.openfinance.entity.Currency::getId)
                .orElse(null);
    }

    private void validateReportingCurrency(String currency, Long userId) {
        String reportingCurrency = defaultCurrencyProvider.resolveForUser(userId);
        if (currency.equalsIgnoreCase(reportingCurrency)) return;
        try {
            exchangeRateService.getExchangeRate(
                    currency, reportingCurrency, ReportingClock.today());
        } catch (IllegalStateException e) {
            throw new IllegalArgumentException(
                    messageSource.getMessage(
                            "budget.currency.unavailable",
                            new Object[] {currency, reportingCurrency},
                            LocaleContextHolder.getLocale()),
                    e);
        }
    }

    private void indexBudgetSearchTokens(Budget budget, String notes) {
        try {
            javax.crypto.SecretKey key = org.openfinance.security.EncryptionContext.getKey();
            if (key == null) {
                return;
            }
            javax.crypto.SecretKey searchKey = searchTokenService.deriveSearchKey(key);
            searchTokenService.indexEntity(
                    budget.getUserId(),
                    "BUDGET",
                    budget.getId(),
                    java.util.List.<String[]>of(new String[] {"notes", notes}),
                    searchKey);
        } catch (Exception e) {
            log.warn("Failed to index budget {} search tokens: {}", budget.getId(), e.getMessage());
        }
    }

    /** Native progress stays native; summary rows share a dated reporting-currency snapshot. */
    private BudgetProgressResponse convertSummaryProgress(
            BudgetProgressResponse progress, Long userId) {
        progress.setNativeCurrency(progress.getCurrency());
        progress.setNativeBudgeted(progress.getBudgeted());
        progress.setNativeSpent(progress.getSpent());
        progress.setNativeRemaining(progress.getRemaining());
        progress.setNativeAllowance(progress.getAllowance());
        progress.setNativeCarryover(progress.getCarryover());
        String currency = defaultCurrencyProvider.resolveForUser(userId);
        if (!currency.equalsIgnoreCase(progress.getCurrency())) {
            LocalDate date = ReportingClock.today();
            BigDecimal budgeted =
                    exchangeRateService.convert(
                            progress.getBudgeted(), progress.getCurrency(), currency, date);
            BigDecimal spent =
                    exchangeRateService.convert(
                            progress.getSpent(), progress.getCurrency(), currency, date);
            if (progress.getAllowance() != null)
                progress.setAllowance(
                        exchangeRateService.convert(
                                progress.getAllowance(), progress.getCurrency(), currency, date));
            if (progress.getCarryover() != null)
                progress.setCarryover(
                        exchangeRateService.convert(
                                progress.getCarryover(), progress.getCurrency(), currency, date));
            progress.setBudgeted(budgeted);
            progress.setSpent(spent);
            progress.setRemaining(budgeted.subtract(spent));
        }
        progress.setCurrency(currency);
        return progress;
    }
}
