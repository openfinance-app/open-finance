package org.openfinance.service;

import java.math.BigDecimal;
import java.util.List;
import java.util.Locale;
import java.util.Objects;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.config.EncryptionProperties;
import org.openfinance.dto.CategoryDeletionImpact;
import org.openfinance.dto.CategoryRequest;
import org.openfinance.dto.CategoryResponse;
import org.openfinance.dto.CategoryTreeNode;
import org.openfinance.entity.Category;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.OperationType;
import org.openfinance.exception.CategoryNotFoundException;
import org.openfinance.exception.InvalidCategoryException;
import org.openfinance.mapper.CategoryMapper;
import org.openfinance.repository.BudgetRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.PayeeRepository;
import org.openfinance.repository.RecurringTransactionRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.TransactionSplitRepository;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionService;
import org.openfinance.service.history.ReversibleOperation;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.context.MessageSource;
import org.springframework.context.i18n.LocaleContextHolder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service layer for managing transaction categories.
 *
 * <p>This service handles business logic for category CRUD operations, including:
 *
 * <ul>
 *   <li>Creating new categories with encrypted names (user categories only)
 *   <li>Updating existing categories
 *   <li>Deleting categories (only if not used and not system category)
 *   <li>Retrieving categories with decrypted data
 *   <li>Validating parent-child relationships
 * </ul>
 *
 * <p><strong>Security Note:</strong> The {@code name} field is encrypted for user-created
 * categories but NOT for system categories (created by CategorySeeder). The encryption key must be
 * provided by the caller for user categories.
 *
 * <p>Requirement REQ-2.4: Category Management - CRUD operations for transaction categories
 *
 * <p>Requirement REQ-2.18: Data encryption at rest for sensitive fields
 *
 * <p>Requirement REQ-3.2: Authorization - Users can only access their own categories
 *
 * @see org.openfinance.entity.Category
 * @see org.openfinance.dto.CategoryRequest
 * @see org.openfinance.dto.CategoryResponse
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class CategoryService {

    private final CategoryRepository categoryRepository;
    private final CategoryActivityService categoryActivityService;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final TransactionRepository transactionRepository;
    private final TransactionSplitRepository transactionSplitRepository;
    private final RecurringTransactionRepository recurringTransactionRepository;
    private final PayeeRepository payeeRepository;
    private final BudgetRepository budgetRepository;
    private final CategoryMapper categoryMapper;
    private final EncryptionService encryptionService;
    private final MessageSource messageSource;
    private final OperationHistoryService operationHistoryService;
    private final EncryptionProperties encryptionProperties;

    /**
     * Creates a new category for the specified user.
     *
     * <p>The category name is encrypted before storing in the database (user categories only). The
     * encryption key must be derived from the user's master password.
     *
     * <p>Validates parent-child relationships:
     *
     * <ul>
     *   <li>Parent must exist and belong to the same user
     * </ul>
     *
     * <p>Requirement REQ-2.4.1: Create new category with encrypted sensitive data
     *
     * @param userId the ID of the user creating the category
     * @param request the category creation request containing category details
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the created category with decrypted data
     * @throws IllegalArgumentException if userId, request, or encryptionKey is null
     * @throws CategoryNotFoundException if parent category does not exist
     * @throws InvalidCategoryException if parent-child validation fails
     */
    @ReversibleOperation(
            entity = EntityType.CATEGORY,
            operation = OperationType.CREATE,
            userArgument = 0,
            idArgument = -1)
    public CategoryResponse createCategory(Long userId, CategoryRequest request) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Category request cannot be null");
        }
        log.debug("Creating category for user {}: name={}", userId, request.getName());

        // Validate parent-child relationship if parent is specified
        if (request.getParentId() != null) {
            validateParentCategory(userId, request.getParentId());
        }

        // Bug #5 fix: prevent duplicate names among siblings (same parent)
        checkDuplicateName(userId, request.getName(), request.getParentId(), null);

        // Map request to entity
        Category category = categoryMapper.toEntity(request);
        category.setUserId(userId);

        // Save to database (name is automatically encrypted by JPA converter)
        Category savedCategory = categoryRepository.save(category);
        log.info("Category created successfully: id={}, userId={}", savedCategory.getId(), userId);

        operationHistoryService.record(
                userId,
                EntityType.CATEGORY,
                savedCategory.getId(),
                request.getName(),
                OperationType.CREATE,
                (Object) null,
                null);
        // Decrypt and return response
        return toResponseWithDecryption(savedCategory);
    }

    /**
     * Updates an existing category.
     *
     * <p>Only non-system categories can be updated. System categories (isSystem=true) are
     * read-only.
     *
     * <p>Requirement REQ-2.4.2: Update category information
     *
     * @param userId the ID of the user updating the category
     * @param categoryId the ID of the category to update
     * @param request the category update request
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the updated category with decrypted data
     * @throws CategoryNotFoundException if category does not exist or does not belong to the user
     * @throws InvalidCategoryException if attempting to update a system category or validation
     *     fails
     */
    @ReversibleOperation(
            entity = EntityType.CATEGORY,
            operation = OperationType.UPDATE,
            userArgument = 0,
            idArgument = 1)
    @CacheEvict(value = "borrowingCapacity", key = "#userId")
    public CategoryResponse updateCategory(Long userId, Long categoryId, CategoryRequest request) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (categoryId == null) {
            throw new IllegalArgumentException("Category ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Category request cannot be null");
        }
        log.debug("Updating category: id={}, userId={}", categoryId, userId);

        // Fetch existing category
        Category existingCategory =
                categoryRepository
                        .findByIdAndUserId(categoryId, userId)
                        .orElseThrow(() -> new CategoryNotFoundException(categoryId));

        // Prevent updating system categories
        if (existingCategory.getIsSystem()) {
            throw new InvalidCategoryException("System categories cannot be updated");
        }

        // Validate parent-child relationship if parent is being changed
        if (request.getParentId() != null
                && !request.getParentId().equals(existingCategory.getParentId())) {
            validateParentCategory(userId, request.getParentId());

            java.util.Set<Long> ancestors = new java.util.HashSet<>();
            ancestors.add(categoryId);
            Long ancestorId = request.getParentId();
            while (ancestorId != null) {
                if (!ancestors.add(ancestorId)) {
                    throw new InvalidCategoryException(
                            "Category cannot be moved under its descendant");
                }
                Category ancestor =
                        categoryRepository
                                .findByIdAndUserId(ancestorId, userId)
                                .orElseThrow(
                                        () ->
                                                new InvalidCategoryException(
                                                        "Invalid category parent"));
                ancestorId = ancestor.getParentId();
            }
        }

        // Bug #5 fix: prevent duplicate names among siblings (same parent), excluding self
        if (request.getName() != null && !request.getName().isBlank()) {
            Long effectiveParentId =
                    request.isParentIdPresent()
                            ? request.getParentId()
                            : existingCategory.getParentId();
            checkDuplicateName(userId, request.getName(), effectiveParentId, categoryId);
        }

        // Update fields
        categoryMapper.updateEntityFromRequest(request, existingCategory);
        if (request.isParentIdPresent()) existingCategory.setParentId(request.getParentId());

        // Save and return
        Category updatedCategory = categoryRepository.save(existingCategory);
        log.info("Category updated successfully: id={}", updatedCategory.getId());

        return toResponseWithDecryption(updatedCategory);
    }

    /**
     * Deletes a category.
     *
     * <p>Requirement REQ-2.4.1: Delete category
     *
     * <p>Requirement REQ-2.4.2: Prevent deleting system categories, categories with subcategories,
     * or categories used by transactions
     *
     * @param userId the ID of the user requesting the deletion
     * @param categoryId the ID of the category to delete
     * @throws CategoryNotFoundException if category does not exist or does not belong to the user
     * @throws InvalidCategoryException if category cannot be deleted (system category, has
     *     subcategories, or used by transactions)
     */
    @Transactional
    @ReversibleOperation(
            entity = EntityType.CATEGORY,
            operation = OperationType.DELETE,
            userArgument = 0,
            idArgument = 1)
    @CacheEvict(value = "borrowingCapacity", key = "#userId")
    public void deleteCategory(Long userId, Long categoryId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (categoryId == null) {
            throw new IllegalArgumentException("Category ID cannot be null");
        }
        log.debug(
                "Deleting category: id={}, userId={}, keyPresent={}",
                categoryId,
                userId,
                EncryptionContext.getKey() != null);

        // Fetch existing category
        Category category =
                categoryRepository
                        .findByIdAndUserId(categoryId, userId)
                        .orElseThrow(() -> new CategoryNotFoundException(categoryId));

        // Prevent deleting system categories
        if (category.getIsSystem()) {
            throw new InvalidCategoryException("System categories cannot be deleted");
        }

        // Prevent deleting categories with subcategories
        if (categoryRepository.hasSubcategories(categoryId)) {
            throw new InvalidCategoryException(
                    "Cannot delete category with subcategories. Delete subcategories first.");
        }

        // Requirement REQ-2.4.2: Prevent deleting categories that are used by
        // transactions
        Long txCount = transactionRepository.countByCategoryId(categoryId);
        if (txCount != null && txCount > 0) {
            throw new InvalidCategoryException(
                    "Cannot delete category that is assigned to "
                            + txCount
                            + " transaction(s). Reassign or delete the transactions first.");
        }

        validateDeletionReferences(categoryId);

        // Capture snapshot before delete for history (only if key provided)
        CategoryResponse beforeDeleteSnapshot = null;
        String decryptedName = null;
        if (EncryptionContext.getKey() != null) {
            try {
                beforeDeleteSnapshot = toResponseWithDecryption(category);
                decryptedName = beforeDeleteSnapshot.getName();
            } catch (Exception e) {
                log.warn("Failed to capture snapshot for history: {}", e.getMessage());
            }
        }

        // Delete category
        categoryRepository.delete(category);
        log.info("Category deleted successfully: id={}", categoryId);

        // Record in operation history (if not suppressed)
        operationHistoryService.record(
                userId,
                EntityType.CATEGORY,
                categoryId,
                decryptedName != null ? decryptedName : "Category " + categoryId,
                OperationType.DELETE,
                beforeDeleteSnapshot,
                null);
    }

    @Transactional(readOnly = true)
    public CategoryDeletionImpact getDeletionImpact(Long userId, Long categoryId) {
        Category category =
                categoryRepository
                        .findByIdAndUserId(categoryId, userId)
                        .orElseThrow(() -> new CategoryNotFoundException(categoryId));
        return new CategoryDeletionImpact(
                Boolean.TRUE.equals(category.getIsSystem()),
                categoryRepository.hasSubcategories(categoryId),
                transactionRepository.countByCategoryId(categoryId),
                transactionSplitRepository.countByCategoryId(categoryId),
                recurringTransactionRepository.countByCategoryId(categoryId),
                payeeRepository.countByDefaultCategoryId(categoryId),
                budgetRepository.countByCategoryId(categoryId));
    }

    private void validateDeletionReferences(Long categoryId) {
        long splits = transactionSplitRepository.countByCategoryId(categoryId);
        if (splits > 0) throw InvalidCategoryException.referencedBy("splits", splits);
        long recurring = recurringTransactionRepository.countByCategoryId(categoryId);
        if (recurring > 0) throw InvalidCategoryException.referencedBy("recurring", recurring);
        long payees = payeeRepository.countByDefaultCategoryId(categoryId);
        if (payees > 0) throw InvalidCategoryException.referencedBy("payees", payees);
    }

    /**
     * Retrieves a category by ID for a specific user, decrypting sensitive fields and localizing
     * system category names.
     *
     * <p>Requirement REQ-2.4.1: Get category by ID
     *
     * <p>Requirement REQ-2.18: Data encryption at rest
     *
     * @param userId the ID of the user requesting the category
     * @param categoryId the ID of the category to retrieve
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return the category response with decrypted data
     * @throws CategoryNotFoundException if category does not exist or does not belong to the user
     */
    @Transactional(readOnly = true)
    public CategoryResponse getCategoryById(Long userId, Long categoryId) {
        return getCategoryById(userId, categoryId, LocaleContextHolder.getLocale());
    }

    /**
     * Retrieves a category by ID for a specific user, decrypting sensitive fields and localizing
     * system category names.
     *
     * @param userId the ID of the user requesting the category
     * @param categoryId the ID of the category to retrieve
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @param locale the locale for localized category names
     * @return the category response with decrypted and localized data
     * @throws CategoryNotFoundException if category does not exist or does not belong to the user
     */
    @Transactional(readOnly = true)
    public CategoryResponse getCategoryById(Long userId, Long categoryId, Locale locale) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (categoryId == null) {
            throw new IllegalArgumentException("Category ID cannot be null");
        }

        log.debug(
                "Fetching category: id={}, userId={}, locale={}, keyPresent={}",
                categoryId,
                userId,
                locale,
                EncryptionContext.getKey() != null);

        Category category =
                categoryRepository
                        .findByIdAndUserId(categoryId, userId)
                        .orElseThrow(() -> new CategoryNotFoundException(categoryId));

        if (!canReadUserCategoryFields() && !category.getIsSystem()) {
            throw new IllegalArgumentException("Encryption key required for user categories");
        }

        return toResponseWithDecryption(category, locale);
    }

    /**
     * Retrieves all categories for a user.
     *
     * <p>Requirement REQ-2.4.1: List all user categories
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of categories with decrypted data
     */
    @Transactional(readOnly = true)
    public List<CategoryResponse> getAllCategories(Long userId) {
        return getAllCategories(userId, LocaleContextHolder.getLocale());
    }

    /**
     * Retrieves all categories for a user with localized system category names.
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @param locale the locale for localized category names
     * @return list of categories with decrypted and localized data
     */
    @Transactional(readOnly = true)
    public List<CategoryResponse> getAllCategories(Long userId, Locale locale) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        log.debug(
                "Fetching categories for user {}, locale={}, keyPresent={}",
                userId,
                locale,
                EncryptionContext.getKey() != null);

        List<Category> categories = categoryRepository.findByUserId(userId);

        if (!canReadUserCategoryFields()) {
            log.info(
                    "Encryption key missing for user {}; returning only system categories", userId);
            return categories.stream()
                    .filter(Category::getIsSystem)
                    .map(category -> toResponseWithDecryption(category, locale))
                    .collect(Collectors.toList());
        }

        return categories.stream()
                .map(category -> toResponseWithDecryption(category, locale))
                .collect(Collectors.toList());
    }

    /**
     * Retrieves all root categories (categories without a parent).
     *
     * <p>Requirement REQ-2.4.1: List root categories
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of root categories
     */
    @Transactional(readOnly = true)
    public List<CategoryResponse> getRootCategories(Long userId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Fetching root categories for user {}", userId);

        List<Category> categories = categoryRepository.findRootCategoriesByUserId(userId);

        return categories.stream()
                .map(category -> toResponseWithDecryption(category))
                .collect(Collectors.toList());
    }

    /**
     * Retrieves subcategories of a parent category.
     *
     * <p>Requirement REQ-2.4.1: List subcategories
     *
     * @param userId the ID of the user
     * @param parentId the ID of the parent category
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of subcategories
     */
    @Transactional(readOnly = true)
    public List<CategoryResponse> getSubcategories(Long userId, Long parentId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (parentId == null) {
            throw new IllegalArgumentException("Parent ID cannot be null");
        }
        log.debug("Fetching subcategories for user {}, parentId={}", userId, parentId);

        List<Category> categories = categoryRepository.findByUserIdAndParentId(userId, parentId);

        return categories.stream()
                .map(category -> toResponseWithDecryption(category))
                .collect(Collectors.toList());
    }

    /**
     * Retrieves hierarchical category tree for a user.
     *
     * <p>Returns categories organized in a tree structure with parent categories containing their
     * subcategories. This is used by the category management page to display hierarchical category
     * organization.
     *
     * <p>Requirements: REQ-CAT-3.1 - Hierarchical category tree display
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of root categories with their subcategories nested
     */
    @Transactional(readOnly = true)
    public List<CategoryTreeNode> getCategoryTree(Long userId) {
        return getCategoryTree(userId, LocaleContextHolder.getLocale());
    }

    /**
     * Retrieves hierarchical category tree for a user with locale-aware names.
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @param locale the display locale for resolving system category names
     * @return list of root categories with their subcategories nested
     */
    @Transactional(readOnly = true)
    public List<CategoryTreeNode> getCategoryTree(Long userId, Locale locale) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug(
                "Building category tree for user {}, keyPresent={}",
                userId,
                EncryptionContext.getKey() != null);

        // Fetch all categories for the user
        final List<Category> categoriesForTree;

        if (!canReadUserCategoryFields()) {
            categoriesForTree =
                    categoryRepository.findByUserId(userId).stream()
                            .filter(Category::getIsSystem)
                            .collect(Collectors.toList());
        } else {
            categoriesForTree = categoryRepository.findByUserId(userId);
        }

        String currency = defaultCurrencyProvider.resolveForUser(userId);
        java.util.Map<Long, CategoryActivityService.Activity> activity =
                canReadUserCategoryFields()
                        ? categoryActivityService.summarize(userId, categoriesForTree, currency)
                        : java.util.Map.of();

        // Build tree starting from root categories (those without parent)
        List<CategoryTreeNode> rootNodes =
                categoriesForTree.stream()
                        .filter(c -> c.getParentId() == null)
                        .sorted(
                                (c1, c2) -> {
                                    String name1 =
                                            c1.getIsSystem()
                                                    ? resolveDisplayName(c1, c1.getName(), locale)
                                                    : decryptName(c1);
                                    String name2 =
                                            c2.getIsSystem()
                                                    ? resolveDisplayName(c2, c2.getName(), locale)
                                                    : decryptName(c2);
                                    return name1.compareToIgnoreCase(name2);
                                })
                        .map(c -> buildTreeNode(c, categoriesForTree, locale, activity, currency))
                        .collect(Collectors.toList());

        return rootNodes;
    }

    /** Recursively builds a tree node from a category entity. */
    private CategoryTreeNode buildTreeNode(
            Category category,
            List<Category> allCategories,
            Locale locale,
            java.util.Map<Long, CategoryActivityService.Activity> activity,
            String currency) {
        // Find subcategories
        List<CategoryTreeNode> children =
                allCategories.stream()
                        .filter(c -> category.getId().equals(c.getParentId()))
                        .sorted(
                                (c1, c2) -> {
                                    String plainName1 =
                                            c1.getIsSystem() ? c1.getName() : decryptName(c1);
                                    String plainName2 =
                                            c2.getIsSystem() ? c2.getName() : decryptName(c2);
                                    String name1 = resolveDisplayName(c1, plainName1, locale);
                                    String name2 = resolveDisplayName(c2, plainName2, locale);
                                    return name1.compareToIgnoreCase(name2);
                                })
                        .map(c -> buildTreeNode(c, allCategories, locale, activity, currency))
                        .collect(Collectors.toList());

        // Get decrypted/localized name
        String plainName = category.getIsSystem() ? category.getName() : decryptName(category);
        String name = resolveDisplayName(category, plainName, locale);

        CategoryActivityService.Activity totals =
                activity.getOrDefault(
                        category.getId(),
                        new CategoryActivityService.Activity(BigDecimal.ZERO, BigDecimal.ZERO, 0));

        return CategoryTreeNode.builder()
                .id(category.getId())
                .name(name)
                .icon(category.getIcon())
                .color(category.getColor())
                .mccCode(category.getMccCode())
                .parentId(category.getParentId())
                .subcategories(children)
                .transactionCount(totals.transactionCount())
                .totalAmount(totals.net())
                .directAmount(totals.directNet())
                .directTransactionCount(totals.directTransactionCount())
                .incomeAmount(totals.income())
                .expenseAmount(totals.expenses())
                .currency(currency)
                .isSystem(category.getIsSystem())
                .build();
    }

    /** Returns the category name (already decrypted by JPA converter). */
    private String decryptName(Category category) {
        return category.getName();
    }

    /**
     * Checks that no sibling category with the same name (case-insensitive) exists for the user
     * under the same parent.
     *
     * <p>Because user-category names are encrypted at rest, this check decrypts all existing names
     * and compares them in-memory. System-category names are stored in plain text.
     *
     * <p>Uniqueness is scoped to siblings: the same leaf name may appear under different parents
     * (e.g. "Informatique" and "Loisirs:Informatique").
     *
     * @param userId the owning user
     * @param requestedName the plain-text name being requested
     * @param parentId the parent category id the name will live under (may be null for roots)
     * @param excludeId optional ID of the category being updated (to exclude itself from the check)
     * @throws InvalidCategoryException if a duplicate sibling name already exists
     */
    private void checkDuplicateName(
            Long userId, String requestedName, Long parentId, Long excludeId) {
        String normalised = requestedName.trim().toLowerCase(Locale.ROOT);
        List<Category> existing = categoryRepository.findByUserId(userId);
        for (Category cat : existing) {
            if (excludeId != null && cat.getId().equals(excludeId)) continue;
            // Uniqueness is scoped to siblings: the same leaf name may appear under
            // different parents (e.g. "Informatique" and "Loisirs:Informatique").
            if (!Objects.equals(cat.getParentId(), parentId)) continue;
            String plainName = cat.getIsSystem() ? cat.getName() : decryptName(cat);
            if (plainName != null && plainName.trim().toLowerCase(Locale.ROOT).equals(normalised)) {
                throw new InvalidCategoryException(
                        "A category named '" + requestedName + "' already exists.");
            }
        }
    }

    /**
     * Validates that a parent category exists and belongs to the user.
     *
     * @param userId the ID of the user
     * @param parentId the ID of the parent category
     * @throws CategoryNotFoundException if parent does not exist
     */
    private void validateParentCategory(Long userId, Long parentId) {
        categoryRepository
                .findByIdAndUserId(parentId, userId)
                .orElseThrow(() -> new CategoryNotFoundException(parentId));
    }

    /**
     * Resolves the display name for a category in the requested locale.
     *
     * <p>For system categories with a {@code nameKey}, the name is resolved via {@link
     * MessageSource} with the English name as the fallback. For user-created categories, the stored
     * name (already decrypted by the caller) is returned unchanged.
     *
     * @param category the category entity
     * @param plainName the already-decrypted (or plain-text system) name
     * @param locale the desired display locale
     * @return localized display name
     */
    private String resolveDisplayName(Category category, String plainName, Locale locale) {
        if (Boolean.TRUE.equals(category.getIsSystem())
                && category.getNameKey() != null
                && !category.getNameKey().isBlank()) {
            return messageSource.getMessage(category.getNameKey(), null, plainName, locale);
        }
        return plainName;
    }

    /**
     * Converts a Category entity to CategoryResponse with decryption.
     *
     * <p>System categories are NOT encrypted, so decryption is only applied to user categories.
     *
     * @param category the category entity
     * @param encryptionKey the decryption key
     * @return the response DTO with decrypted data
     */
    private CategoryResponse toResponseWithDecryption(Category category) {
        return toResponseWithDecryption(category, LocaleContextHolder.getLocale());
    }

    /**
     * Converts a Category entity to CategoryResponse with decryption and locale-aware name
     * resolution.
     *
     * <p>System categories are NOT encrypted, so decryption is only applied to user categories.
     * System category names are resolved via {@link MessageSource} using the given locale.
     *
     * @param category the category entity
     * @param encryptionKey the decryption key
     * @param locale the locale for resolving system category names
     * @return the response DTO with decrypted/localized data
     */
    private CategoryResponse toResponseWithDecryption(Category category, Locale locale) {
        CategoryResponse response = categoryMapper.toResponse(category);
        response.setCanonicalName(category.getName());

        // Resolve name: system categories use MessageSource; user categories are
        // already decrypted by JPA converter
        if (category.getIsSystem()) {
            response.setName(resolveDisplayName(category, category.getName(), locale));
        } else {
            response.setName(category.getName());
        }

        // Set parent name if parent exists
        if (category.getParentId() != null) {
            categoryRepository
                    .findById(category.getParentId())
                    .ifPresent(
                            parent -> {
                                if (parent.getIsSystem()) {
                                    response.setParentName(
                                            resolveDisplayName(parent, parent.getName(), locale));
                                } else {
                                    response.setParentName(parent.getName());
                                }
                            });
        }

        // Set subcategory count
        int subcategoryCount = categoryRepository.countSubcategories(category.getId());
        response.setSubcategoryCount(subcategoryCount);

        return response;
    }

    private boolean canReadUserCategoryFields() {
        return !encryptionProperties.isEnabled() || EncryptionContext.getKey() != null;
    }
}
