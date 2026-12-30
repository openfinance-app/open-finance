package org.openfinance.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.stream.Collectors;
import javax.crypto.SecretKey;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.config.EncryptionProperties;
import org.openfinance.dto.AmountCurrencyMode;
import org.openfinance.dto.AssetRequest;
import org.openfinance.dto.AssetResponse;
import org.openfinance.dto.AssetSearchCriteria;
import org.openfinance.dto.AssetSummaryResponse;
import org.openfinance.dto.AssetValuationHistory;
import org.openfinance.dto.AssetValuationRequest;
import org.openfinance.dto.MetadataUpdateRequest;
import org.openfinance.dto.PortfolioTotals;
import org.openfinance.entity.Account;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.AssetValuationMode;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.Transaction;
import org.openfinance.exception.AccountNotFoundException;
import org.openfinance.exception.AssetNotFoundException;
import org.openfinance.exception.InvalidAssetStateException;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.mapper.AssetMapper;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.NetWorthRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionService;
import org.openfinance.service.history.ReversibleOperation;
import org.openfinance.specification.AssetSpecification;
import org.openfinance.util.AmountComparison;
import org.openfinance.util.InvestmentHoldings;
import org.openfinance.util.InvestmentHoldings.Position;
import org.openfinance.util.PhysicalAssetTimeline;
import org.openfinance.util.ReportingClock;
import org.springframework.cache.annotation.CacheEvict;
import org.springframework.cache.annotation.Caching;
import org.springframework.data.domain.Page;
import org.springframework.data.domain.PageImpl;
import org.springframework.data.domain.Pageable;
import org.springframework.data.domain.Sort;
import org.springframework.data.jpa.domain.Specification;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Service layer for managing investment assets.
 *
 * <p>This service handles business logic for asset CRUD operations, including:
 *
 * <ul>
 *   <li>Creating new assets with encrypted sensitive fields (name, notes)
 *   <li>Updating existing assets (including price updates)
 *   <li>Deleting assets
 *   <li>Retrieving assets with decrypted data and calculated fields
 *   <li>Portfolio analytics (total value, cost, gains by type/currency)
 * </ul>
 *
 * <p><strong>Security Note:</strong> The {@code name} and {@code notes} fields are encrypted before
 * storing in the database and decrypted when reading. The encryption key must be provided by the
 * caller (typically from the user's session after authentication).
 *
 * <p>Requirement REQ-2.6: Asset Management - CRUD operations for financial assets
 *
 * <p>Requirement REQ-2.6.2: Track asset details (name, type, quantity, prices)
 *
 * <p>Requirement REQ-2.6.3: Calculate and display portfolio values and gains/losses
 *
 * <p>Requirement REQ-2.18: Data encryption at rest for sensitive fields
 *
 * <p>Requirement REQ-3.2: Authorization - Users can only access their own assets
 *
 * @see org.openfinance.entity.Asset
 * @see org.openfinance.dto.AssetRequest
 * @see org.openfinance.dto.AssetResponse
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class AssetService {

    private final AssetRepository assetRepository;
    private final org.openfinance.repository.RealEstateRepository realEstateRepository;
    private final org.openfinance.repository.LiabilityTrancheRepository liabilityTrancheRepository;
    private final org.openfinance.repository.TransactionRepository transactionRepository;
    private final AccountRepository accountRepository;
    private final CurrencyRepository currencyRepository;
    private final AssetMapper assetMapper;
    private final EncryptionService encryptionService;
    private final UserRepository userRepository;
    private final ExchangeRateService exchangeRateService;
    private final NetWorthRepository netWorthRepository;
    private final AssetPriceHistoryWriter priceHistory;
    private final AssetValuationService valuations;
    private final OperationHistoryService operationHistoryService;
    private final SearchTokenService searchTokenService;
    private final AttachmentService attachmentService;
    private final OwnershipRemovalPolicy removalPolicy;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final EncryptionProperties encryptionProperties;
    private final CurrencyConversionHelper currencyConversionHelper;

    /**
     * Creates a new asset for the specified user.
     *
     * <p>The asset name and notes are encrypted before storing in the database. If an accountId is
     * provided, validates that the account exists and belongs to the user.
     *
     * <p>Requirement REQ-2.6.1: Create new asset with encrypted sensitive data
     *
     * <p>Requirement REQ-2.6.2: Link asset to an account (optional)
     *
     * @param userId the ID of the user creating the asset
     * @param request the asset creation request containing asset details
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the created asset with decrypted data and calculated fields
     * @throws IllegalArgumentException if userId, request, or encryptionKey is null
     * @throws AccountNotFoundException if accountId is provided but account not found or doesn't
     *     belong to user
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "netWorthSummary",
                            "assetAllocation",
                            "networthAllocation"
                        },
                        key = "#userId"),
                @CacheEvict(value = "portfolioPerformance", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ASSET,
            operation = OperationType.CREATE,
            userArgument = 0,
            idArgument = -1)
    public AssetResponse createAsset(Long userId, AssetRequest request) {
        return createAssetInternal(userId, request, false);
    }

    @Transactional(readOnly = true)
    public AssetValuationHistory getValuations(Long assetId, Long userId) {
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        return valuations.history(asset);
    }

    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "netWorthSummary",
                            "assetAllocation",
                            "networthAllocation"
                        },
                        key = "#userId"),
                @CacheEvict(value = "portfolioPerformance", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ASSET,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public AssetResponse changeValuation(
            Long assetId,
            Long userId,
            LocalDate originalDate,
            Long revision,
            AssetValuationRequest request) {
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        AssetResponse before = toResponseWithDecryption(asset);
        valuations.change(asset, originalDate, revision, request);
        assetRepository.save(asset);
        operationHistoryService.record(
                userId,
                EntityType.ASSET,
                assetId,
                asset.getName(),
                OperationType.UPDATE,
                before,
                null);
        return toResponseWithDecryption(asset);
    }

    public AssetResponse createPropertyAsset(Long userId, AssetRequest request) {
        return createAssetInternal(userId, request, true);
    }

    private AssetResponse createAssetInternal(
            Long userId, AssetRequest request, boolean propertyWrite) {
        if (!propertyWrite && request != null && request.getType() == AssetType.REAL_ESTATE) {
            throw new org.openfinance.exception.InvalidTransactionException(
                    "Manage real estate through its property record");
        }

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Asset request cannot be null");
        }

        // Validate account ownership if accountId is provided
        if (request.getAccountId() != null) {
            validateAccountOwnership(request.getAccountId(), userId);
        }

        // Map request to entity
        Asset asset = assetMapper.toEntity(request);
        if (asset.getAcquisitionType() == null)
            asset.setAcquisitionType(org.openfinance.entity.AcquisitionType.PURCHASE);
        asset.setUserId(userId);
        asset.setValuationRemainder(BigDecimal.ZERO);
        asset.setCurrencyId(resolveCurrencyId(asset.getCurrency()));

        // Set the default useful life for newly created depreciating assets.
        if (asset.getUsefulLifeYears() == null
                && asset.getType() != null
                && asset.getType().isDepreciating()) {
            asset.setUsefulLifeYears(asset.getType().getDefaultUsefulLifeYears());
        }

        // Sensitive fields handled by JPA converter automatically

        // Set lastUpdated timestamp to now (initial price entry)
        asset.setLastUpdated(LocalDateTime.now());
        if (asset.isPhysical() || request.getValuationMode() == AssetValuationMode.AUTOMATIC)
            valuations.initialize(asset, request);

        // Save to database
        Asset savedAsset = assetRepository.save(asset);
        if (savedAsset.isPhysical() && request.hasValuation()) valuations.recordInitial(savedAsset);
        priceHistory.record(
                userId,
                savedAsset,
                ReportingClock.today(),
                savedAsset.getCurrentPrice(),
                savedAsset.getCurrency(),
                "MANUAL");
        indexAssetSearchTokens(savedAsset, request.getName());
        log.info("Created asset {} for user {}", savedAsset.getId(), userId);
        invalidateSnapshotsFrom(userId, savedAsset.getPurchaseDate());

        // Manually load account if accountId is present (for accountName in response)
        if (savedAsset.getAccountId() != null) {
            Account account =
                    accountRepository
                            .findByIdAndUserId(savedAsset.getAccountId(), userId)
                            .orElse(null); // Account might have been deleted, so don't fail
            savedAsset.setAccount(account);
        }

        // Decrypt and return response with calculated fields
        AssetResponse assetCreateResponse = toResponseWithDecryption(savedAsset);

        // Record in operation history
        if (!propertyWrite) {
            operationHistoryService.record(
                    userId,
                    EntityType.ASSET,
                    savedAsset.getId(),
                    request.getName(),
                    OperationType.CREATE,
                    (Object) null,
                    null);
        }

        return assetCreateResponse;
    }

    /** Applies only the explicitly supplied metadata; preserves financial state. */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "netWorthSummary",
                            "assetAllocation",
                            "networthAllocation"
                        },
                        key = "#userId"),
                @CacheEvict(value = "portfolioPerformance", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ASSET,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public AssetResponse updateMetadata(
            Long assetId, Long userId, MetadataUpdateRequest.Asset patch) {
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        if ((patch.getBrand() != null || patch.getModel() != null) && !asset.isPhysical()) {
            throw InvalidTransactionException.metadataRequiresPhysicalAsset();
        }
        AssetRequest request =
                AssetRequest.builder()
                        .name(asset.getName())
                        .notes(patch.getNotes())
                        .brand(patch.getBrand())
                        .model(patch.getModel())
                        .build();
        if (patch.isAccountIdPresent()) request.setAccountId(patch.getAccountId());
        return updateAssetInternal(assetId, userId, request, false, false);
    }

    /**
     * Updates an existing asset.
     *
     * <p>Only the asset owner can update the asset. Sensitive fields are re-encrypted if they have
     * changed. If the currentPrice is updated, the lastUpdated timestamp is automatically set to
     * the current time.
     *
     * <p>Requirement REQ-2.6.2: Update asset details
     *
     * <p>Requirement REQ-2.6.4: Update current price and track last updated time
     *
     * <p>Requirement REQ-3.2: Authorization check - verify asset ownership
     *
     * @param assetId the ID of the asset to update
     * @param userId the ID of the user updating the asset (for authorization)
     * @param request the asset update request
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the updated asset with decrypted data and calculated fields
     * @throws AssetNotFoundException if asset not found or doesn't belong to user
     * @throws AccountNotFoundException if accountId is provided but account not found or doesn't
     *     belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "netWorthSummary",
                            "assetAllocation",
                            "networthAllocation"
                        },
                        key = "#userId"),
                @CacheEvict(value = "portfolioPerformance", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ASSET,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public AssetResponse updateAsset(Long assetId, Long userId, AssetRequest request) {
        return updateAssetInternal(assetId, userId, request, false, false);
    }

    public AssetResponse updatePropertyAsset(Long assetId, Long userId, AssetRequest request) {
        return updateAssetInternal(assetId, userId, request, true, true);
    }

    /** Only called by the atomic property-conversion workflow. Keeps source identity and ledger. */
    public void convertImportedPropertyAsset(
            Long assetId, Long userId, org.openfinance.dto.RealEstatePropertyRequest request) {
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        if (asset.getImportSource() == null || asset.getType() == AssetType.REAL_ESTATE)
            throw InvalidTransactionException.investment(
                    "propertyConversion.source",
                    "Choose an imported holding that has not already been converted");
        asset.setType(AssetType.REAL_ESTATE);
        asset.setName(request.getName());
        asset.setSymbol(null);
        asset.setQuantity(BigDecimal.ONE);
        asset.setPurchasePrice(request.getPurchasePrice());
        asset.setCurrentPrice(request.getCurrentValue());
        asset.setReceivedValue(request.getReceivedValue());
        asset.setLastUpdated(LocalDateTime.now());
        assetRepository.save(asset);
        indexAssetSearchTokens(asset, asset.getName());
    }

    @CacheEvict(
            value = {
                "dashboardSummary",
                "netWorthSummary",
                "networthAllocation",
                "assetAllocation",
                "portfolioPerformance"
            },
            allEntries = true)
    public AssetResponse completePurchasePlan(Long assetId, Long userId, AssetRequest request) {
        return updateAssetInternal(assetId, userId, request, false, true);
    }

    private void validateImportedHoldingEdit(Asset asset, AssetRequest request) {
        if (asset.getType() == AssetType.REAL_ESTATE) return;
        if (asset.getImportSource() == null && asset.getImportOpeningQuantity() == null) return;
        if ((request.getType() != null
                        && (request.getType().isPhysical()
                                || request.getType() == AssetType.REAL_ESTATE))
                || request.getAcquisitionType() == AcquisitionType.PLANNED) {
            throw InvalidTransactionException.investment(
                    "holding", "An investment holding must remain an active financial asset");
        }
        if ((request.getCurrency() != null
                        && !request.getCurrency().equalsIgnoreCase(asset.getCurrency()))
                || (request.getQuantity() != null
                        && request.getQuantity().compareTo(asset.getQuantity()) != 0)
                || (request.getPurchasePrice() != null
                        && request.getPurchasePrice().compareTo(asset.getPurchasePrice()) != 0)
                || (request.getPurchaseDate() != null
                        && !request.getPurchaseDate().equals(asset.getPurchaseDate()))
                || ((request.isAccountIdPresent() || request.getAccountId() != null)
                        && !java.util.Objects.equals(
                                request.getAccountId(), asset.getAccountId()))) {
            throw new InvalidTransactionException(
                    "Holding quantities and costs are derived from their investment movements; edit the transactions instead");
        }
    }

    void correctPurchasePrice(Asset asset, BigDecimal unitPrice) {
        valuations.preserveExisting(asset);
        AssetResponse previous = toResponseWithDecryption(asset);
        asset.setPurchasePrice(unitPrice);
        valuations.update(asset, new AssetRequest(), previous);
        assetRepository.save(asset);
    }

    private AssetResponse updateAssetInternal(
            Long assetId,
            Long userId,
            AssetRequest request,
            boolean propertyWrite,
            boolean completingPlan) {
        log.debug("Updating asset {}: userId={}", assetId, userId);

        if (assetId == null) {
            throw new IllegalArgumentException("Asset ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Asset request cannot be null");
        }
        // Fetch asset and verify ownership (Requirement 3.2: Authorization)
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        if (completingPlan && asset.getArchivedOn() != null) {
            throw InvalidTransactionException.removal(
                    "archivedPlan", "Restore the purchase plan before completing it.");
        }
        if (!completingPlan
                && asset.getAcquisitionType() == AcquisitionType.PLANNED
                && request.getAcquisitionType() != null
                && request.getAcquisitionType() != AcquisitionType.PLANNED) {
            throw new InvalidTransactionException(
                    "Use Complete purchase to review funding and acquire this plan");
        }
        if (!propertyWrite
                && (asset.getType() == AssetType.REAL_ESTATE
                        || request.getType() == AssetType.REAL_ESTATE)) {
            throw new org.openfinance.exception.InvalidTransactionException(
                    "Manage real estate through its property record");
        }

        if (request.getCurrency() != null
                && !request.getCurrency().equalsIgnoreCase(asset.getCurrency())
                && !transactionRepository.findByAssetIdAndUserId(assetId, userId).isEmpty()) {
            throw new InvalidTransactionException(
                    "Reverse asset cost movements before correcting its currency");
        }
        validateImportedHoldingEdit(asset, request);
        if (request.getPurchaseDate() != null
                && transactionRepository.findByAssetIdAndUserId(assetId, userId).stream()
                        .filter(
                                tx ->
                                        !asset.isPhysical()
                                                || tx.getMovementType()
                                                        == org.openfinance.entity.MovementType
                                                                .MAINTENANCE
                                                || tx.getMovementType()
                                                        == org.openfinance.entity.MovementType
                                                                .CAPITAL_IMPROVEMENT)
                        .anyMatch(tx -> tx.getDate().isBefore(request.getPurchaseDate()))) {
            throw new InvalidTransactionException(
                    "Acquisition cannot follow an existing asset cost movement");
        }
        // Capture snapshot before update for history
        if (request.getType() != null
                && !request.getType().isPhysical()
                && transactionRepository.findByAssetIdAndUserId(assetId, userId).stream()
                        .anyMatch(
                                tx ->
                                        !Boolean.TRUE.equals(tx.getIsDeleted())
                                                && tx.getMovementType()
                                                        == org.openfinance.entity.MovementType
                                                                .CAPITAL_IMPROVEMENT)) {
            throw InvalidAssetStateException.typeHasImprovements(assetId);
        }
        if (asset.isPhysical()) valuations.preserveExisting(asset);
        AssetResponse beforeAssetSnapshot = toResponseWithDecryption(asset);

        // Store old price and purchase date to detect changes relevant to net worth
        // history
        BigDecimal oldPrice = asset.getCurrentPrice();
        BigDecimal oldQuantity = asset.getQuantity();
        LocalDate oldPurchaseDate = asset.getPurchaseDate();

        // Validate account ownership if accountId is provided
        if (request.getAccountId() != null) {
            validateAccountOwnership(request.getAccountId(), userId);
        }

        // Update fields from request (only non-null fields will be copied)
        assetMapper.updateEntityFromRequest(request, asset);
        if (request.isConditionPresent()) asset.setCondition(request.getCondition());
        if (request.isWarrantyExpirationPresent())
            asset.setWarrantyExpiration(request.getWarrantyExpiration());
        if (request.isUsefulLifeYearsPresent())
            asset.setUsefulLifeYears(request.getUsefulLifeYears());

        if (request.isReceivedValuePresent()) asset.setReceivedValue(request.getReceivedValue());
        if (request.isAccountIdPresent() || request.getAccountId() != null) {
            asset.setAccountId(request.getAccountId());
            asset.setAccount(null);
        }
        if (!asset.isPhysical()
                && (asset.getCurrentPrice().compareTo(oldPrice) != 0
                        || asset.getQuantity().compareTo(oldQuantity) != 0)) {
            // An explicit unit price already defines the total exactly; do not round it by
            // redistributing that total at the scale used for derived valuations.
            asset.setValuationRemainder(BigDecimal.ZERO);
        }
        asset.setCurrencyId(resolveCurrencyId(asset.getCurrency()));

        // Preserve explicit clears; only omitted values can receive a default.
        if (!request.isUsefulLifeYearsPresent()
                && asset.getUsefulLifeYears() == null
                && asset.getType() != null
                && asset.getType().isDepreciating()) {
            asset.setUsefulLifeYears(asset.getType().getDefaultUsefulLifeYears());
        }

        // Sensitive fields handled by JPA converter — just set plain text from request
        if (request.getName() != null) asset.setName(request.getName());

        if (request.getNotes() != null && !request.getNotes().isBlank()) {
            asset.setNotes(request.getNotes());
        } else if (request.getNotes() != null) {
            // explicit empty notes -> clear stored value
            asset.setNotes(null);
        }

        // Physical asset fields — plain text, converter handles encryption
        if (request.getSerialNumber() != null && !request.getSerialNumber().isBlank()) {
            asset.setSerialNumber(request.getSerialNumber());
        } else if (request.getSerialNumber() != null) {
            asset.setSerialNumber(null);
        }

        if (request.getBrand() != null && !request.getBrand().isBlank()) {
            asset.setBrand(request.getBrand());
        } else if (request.getBrand() != null) {
            asset.setBrand(null);
        }

        if (request.getModel() != null && !request.getModel().isBlank()) {
            asset.setModel(request.getModel());
        } else if (request.getModel() != null) {
            asset.setModel(null);
        }

        // Update lastUpdated timestamp if price changed (Requirement 2.6.5)
        if (asset.isPhysical()
                || asset.getValuationEffectiveDate() != null
                || request.getValuationMode() == AssetValuationMode.AUTOMATIC) {
            valuations.update(asset, request, beforeAssetSnapshot);
        } else if (request.getCurrentPrice() != null
                && request.getCurrentPrice().compareTo(oldPrice) != 0) {
            asset.setLastUpdated(LocalDateTime.now());
            log.debug("Updated price for asset {}", assetId);
        }

        // Save changes
        Asset updatedAsset = assetRepository.save(asset);
        if (request.getCurrentPrice() != null) {
            priceHistory.record(
                    userId,
                    updatedAsset,
                    ReportingClock.today(),
                    updatedAsset.getCurrentPrice(),
                    updatedAsset.getCurrency(),
                    "MANUAL");
        }
        indexAssetSearchTokens(updatedAsset, request.getName());
        log.info("Asset updated successfully: id={}, userId={}", assetId, userId);
        // Today's financial quote must not erase previously observed valuations.
        // Changes to holdings/acquisition inputs still require historical reconstruction.
        LocalDate newPurchaseDate = updatedAsset.getPurchaseDate();
        LocalDate cutoff =
                (oldPurchaseDate != null
                                && (newPurchaseDate == null
                                        || oldPurchaseDate.isBefore(newPurchaseDate)))
                        ? oldPurchaseDate
                        : newPurchaseDate;
        if (historicalInputsChanged(beforeAssetSnapshot, updatedAsset)) {
            invalidateSnapshotsFrom(userId, cutoff);
        } else if (!updatedAsset.isPhysical()) {
            netWorthRepository.deleteByUserIdAndSnapshotDateBetween(
                    userId, ReportingClock.today(), ReportingClock.today());
        }

        // Decrypt and return response with calculated fields
        AssetResponse assetUpdateResponse = toResponseWithDecryption(updatedAsset);

        // Record in operation history
        if (!propertyWrite) {
            operationHistoryService.record(
                    userId,
                    EntityType.ASSET,
                    assetId,
                    request.getName(),
                    OperationType.UPDATE,
                    beforeAssetSnapshot,
                    null);
        }

        return assetUpdateResponse;
    }

    /**
     * Applies a capitalized improvement to a physical asset's cost basis (spec §3.3).
     *
     * <p>Increases {@code currentPrice} by the improvement amount per owned unit (the full amount
     * when {@code quantity} is 1), preserving the exact total using a valuation remainder.
     * Non-physical assets are rejected with {@link InvalidAssetStateException}.
     *
     * <p>Currency guard (Task 6/9): {@code movementCurrency} — the currency the user actually
     * moved, i.e. {@code originalCurrency} when a conversion was applied, else the transaction
     * currency — must match the asset's currency, mirroring the liability guard in {@code
     * TransactionService.applyLinkedMovements}. The caller passes the amount already expressed in
     * the asset's currency (the liability-currency-style total from the conversion fields).
     *
     * @param assetId the ID of the physical asset being improved
     * @param userId the owner's ID
     * @param amount the improvement amount in the asset's currency
     * @param movementDate the movement date (used for net worth snapshot invalidation)
     * @param movementCurrency the currency the movement is expressed in (must match the asset's)
     */
    public void applyCapitalImprovement(
            Long assetId,
            Long userId,
            BigDecimal amount,
            LocalDate movementDate,
            String movementCurrency) {
        applyCapitalImprovement(
                assetId, userId, amount, movementDate, movementCurrency, LocalDateTime.now());
    }

    public void applyCapitalImprovement(
            Long assetId,
            Long userId,
            BigDecimal amount,
            LocalDate movementDate,
            String movementCurrency,
            LocalDateTime recordedAt) {
        Asset asset = findPhysicalAsset(assetId, userId);
        if (asset.getAcquisitionType() == org.openfinance.entity.AcquisitionType.PLANNED) {
            throw new InvalidTransactionException(
                    "Complete the asset's acquisition before capitalizing improvements");
        }
        assertImprovementCurrencyMatches(
                "asset", asset.getId(), asset.getCurrency(), movementCurrency);
        if (movementDate.isBefore(asset.getPurchaseDate())) {
            throw new InvalidTransactionException("An improvement cannot precede acquisition");
        }
        if (amount.signum() == 0) return;
        if (asset.usesAutomaticValuation()) {
            if (!valuations.alreadyIncluded(asset, movementDate, recordedAt))
                asset.setAutomaticIncrease(asset.getAutomaticIncrease().add(amount));
        } else if (improvementAffectsValue(asset, movementDate, recordedAt)) {
            asset.updateTotalValue(asset.getTotalValue().add(amount));
        }
        BigDecimal updated = asset.getCurrentPrice();
        asset.setLastUpdated(LocalDateTime.now());
        assetRepository.save(asset);
        invalidateSnapshotsFrom(userId, movementDate);
        log.info("Applied capital improvement to asset {}", assetId);
    }

    /**
     * Rejects an improvement whose movement currency does not match the improved instrument's
     * currency (Task 6 deferred minor — mirrors the liability currency guard).
     */
    private void assertImprovementCurrencyMatches(
            String instrumentType,
            Long instrumentId,
            String instrumentCurrency,
            String movementCurrency) {
        if (movementCurrency != null
                && instrumentCurrency != null
                && !instrumentCurrency.equalsIgnoreCase(movementCurrency)) {
            throw InvalidTransactionException.improvementCurrencyMismatch(
                    movementCurrency, instrumentCurrency, instrumentId, instrumentType);
        }
    }

    /**
     * Reverses a previously applied capitalized improvement on a physical asset, restoring the
     * prior cost basis (floored at zero).
     *
     * @param assetId the ID of the physical asset
     * @param userId the owner's ID
     * @param amount the original improvement amount
     * @param movementDate the original movement date (used for net worth snapshot invalidation)
     */
    public void reverseCapitalImprovement(
            Long assetId, Long userId, BigDecimal amount, LocalDate movementDate) {
        reverseCapitalImprovement(assetId, userId, amount, movementDate, LocalDateTime.now());
    }

    public void reverseCapitalImprovement(
            Long assetId,
            Long userId,
            BigDecimal amount,
            LocalDate movementDate,
            LocalDateTime recordedAt) {
        if (amount.signum() == 0) return;
        // Existing postings remain reversible even if a legacy type edit changed eligibility.
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        if (asset.getValuationRecordedAt() == null) {
            throw InvalidAssetStateException.valuationBoundaryMissing(assetId);
        }
        if (asset.usesAutomaticValuation()) {
            if (!valuations.alreadyIncluded(asset, movementDate, recordedAt))
                asset.setAutomaticIncrease(
                        asset.getAutomaticIncrease().subtract(amount).max(BigDecimal.ZERO));
        } else if (improvementAffectsValue(asset, movementDate, recordedAt)) {
            asset.updateTotalValue(asset.getTotalValue().subtract(amount).max(BigDecimal.ZERO));
        }
        BigDecimal updated = asset.getCurrentPrice();
        asset.setLastUpdated(LocalDateTime.now());
        assetRepository.save(asset);
        invalidateSnapshotsFrom(userId, movementDate);
        log.info("Reversed capital improvement on asset {}", assetId);
    }

    private boolean improvementAffectsValue(Asset asset, LocalDate date, LocalDateTime recordedAt) {
        LocalDateTime anchor = asset.getValuationRecordedAt();
        if (anchor == null) return true;
        LocalDate effective = asset.getValuationEffectiveDate();
        if (effective == null) effective = ReportingClock.dateOf(anchor);
        return org.openfinance.util.ValuationContributions.applies(
                date, recordedAt, effective, anchor);
    }

    /** Loads the owner's physical item for an improvement. */
    private Asset findPhysicalAsset(Long assetId, Long userId) {
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        if (!asset.isPhysical()) {
            throw InvalidAssetStateException.improvementNotPhysical(
                    assetId, String.valueOf(asset.getType()));
        }
        return asset;
    }

    /**
     * Deletes an asset.
     *
     * <p>Only the owner can delete the asset. Operation History keeps the state needed to restore
     * eligible deletions.
     *
     * <p>Requirement REQ-2.6.2: Delete asset
     *
     * <p>Requirement REQ-3.2: Authorization check - verify asset ownership
     *
     * @param assetId the ID of the asset to delete
     * @param userId the ID of the user deleting the asset (for authorization)
     * @throws AssetNotFoundException if asset not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "netWorthSummary",
                            "assetAllocation",
                            "networthAllocation"
                        },
                        key = "#userId"),
                @CacheEvict(value = "portfolioPerformance", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.ASSET,
            operation = OperationType.DELETE,
            userArgument = 1,
            idArgument = 0)
    public void deleteAsset(Long assetId, Long userId) {
        deleteAssetInternal(assetId, userId, false);
    }

    @ReversibleOperation(
            entity = EntityType.ASSET,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public void setArchived(Long assetId, Long userId, boolean archived) {
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        if (asset.getType() == AssetType.REAL_ESTATE)
            throw new InvalidTransactionException("Manage real estate through its property record");
        if (archived && asset.getSoldDate() != null) OwnershipRemovalPolicy.Block.SOLD.reject();
        if (archived != (asset.getArchivedOn() != null)) {
            asset.setArchivedOn(archived ? ReportingClock.today() : null);
            assetRepository.save(asset);
        }
    }

    public void deletePropertyAsset(Long assetId, Long userId) {
        deleteAssetInternal(assetId, userId, true);
    }

    private void deleteAssetInternal(Long assetId, Long userId, boolean propertyWrite) {
        log.debug(
                "Deleting asset {}: userId={}, keyPresent={}",
                assetId,
                userId,
                EncryptionContext.getKey() != null);

        if (assetId == null) {
            throw new IllegalArgumentException("Asset ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Fetch asset and verify ownership (Requirement 3.2: Authorization)
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));
        if (propertyWrite != (asset.getType() == AssetType.REAL_ESTATE)) {
            throw new org.openfinance.exception.InvalidTransactionException(
                    "Manage real estate through its property record");
        }

        OwnershipRemovalPolicy.Block block = removalPolicy.assetBlock(asset);
        if (block != null) block.reject();

        // Capture snapshot before delete for history (only if key provided)
        AssetResponse beforeDeleteSnapshot = null;
        String label = null;
        if (EncryptionContext.getKey() != null) {
            try {
                beforeDeleteSnapshot = toResponseWithDecryption(asset);
                label = beforeDeleteSnapshot.getName();
            } catch (Exception e) {
                log.warn("Failed to capture snapshot for history: {}", e.getMessage());
            }
        }

        // Hard delete
        LocalDate assetPurchaseDate = asset.getPurchaseDate();
        attachmentService.deleteEntityAttachments(EntityType.ASSET, assetId, userId);
        assetRepository.delete(asset);
        searchTokenService.removeEntity("ASSET", assetId);
        // The property service invalidates the combined operation from the property's own date.
        if (!propertyWrite && assetPurchaseDate != null) {
            netWorthRepository.deleteByUserIdAndSnapshotDateBetween(
                    userId, assetPurchaseDate, ReportingClock.today());
        }

        log.info("Asset deleted successfully: id={}, userId={}", assetId, userId);

        // Record in operation history
        if (!propertyWrite) {
            operationHistoryService.record(
                    userId,
                    EntityType.ASSET,
                    assetId,
                    label != null ? label : "Asset " + assetId,
                    OperationType.DELETE,
                    beforeDeleteSnapshot,
                    null);
        }
    }

    /**
     * Retrieves a single asset by ID.
     *
     * <p>Only the asset owner can retrieve the asset. Sensitive fields are decrypted and calculated
     * fields (total value, gains) are populated.
     *
     * <p>Requirement REQ-2.6.1: Retrieve asset details
     *
     * <p>Requirement REQ-2.6.3: Display calculated fields (value, gains)
     *
     * <p>Requirement REQ-3.2: Authorization check - verify asset ownership
     *
     * @param assetId the ID of the asset to retrieve
     * @param userId the ID of the user retrieving the asset (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return the asset with decrypted data and calculated fields
     * @throws AssetNotFoundException if asset not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public AssetResponse getAssetById(Long assetId, Long userId) {
        log.debug("Retrieving asset {}: userId={}", assetId, userId);

        if (assetId == null) {
            throw new IllegalArgumentException("Asset ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Fetch asset and verify ownership (Requirement 3.2: Authorization)
        Asset asset =
                assetRepository
                        .findByIdAndUserId(assetId, userId)
                        .orElseThrow(() -> AssetNotFoundException.byIdAndUser(assetId, userId));

        // Decrypt and return response with calculated fields
        return toResponseWithDecryption(asset);
    }

    /**
     * Retrieves all assets for a user.
     *
     * <p>Returns all assets with decrypted data and calculated fields.
     *
     * <p>Requirement REQ-2.6.1: List all user assets
     *
     * <p>Requirement REQ-2.6.3: Display portfolio values
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of assets with decrypted data and calculated fields (may be empty)
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public List<AssetResponse> getAssetsByUserId(Long userId) {
        log.debug("Retrieving all assets for user {}", userId);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Fetch all assets for user
        List<Asset> assets = assetRepository.findByUserId(userId);

        log.debug("Found {} assets for user {}", assets.size(), userId);

        // Decrypt and map to responses with calculated fields
        return assets.stream()
                .map(asset -> toResponseWithDecryption(asset))
                .collect(Collectors.toList());
    }

    /**
     * Searches assets with filters and pagination.
     *
     * <p>This method supports dynamic filtering and sorting through the search criteria. All
     * filtering is done at the database level for efficiency.
     *
     * <p><strong>Supported Filters:</strong>
     *
     * <ul>
     *   <li>keyword - Search in asset name (case-insensitive)
     *   <li>type - Filter by asset type
     *   <li>accountId - Filter by account ID
     *   <li>currency - Filter by currency code
     *   <li>symbol - Filter by ticker symbol
     *   <li>purchaseDateFrom - Filter by purchase date >= this date
     *   <li>purchaseDateTo - Filter by purchase date <= this date
     *   <li>valueMin - Filter by minimum total value
     *   <li>valueMax - Filter by maximum total value
     * </ul>
     *
     * @param userId the ID of the user
     * @param criteria the search criteria (all fields optional)
     * @param pageable pagination and sorting parameters (page number, size, sort)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return page of assets matching criteria with decrypted data
     * @throws IllegalArgumentException if userId, criteria, pageable, or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public Page<AssetResponse> searchAssets(
            Long userId, AssetSearchCriteria criteria, Pageable pageable) {

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (criteria == null) {
            throw new IllegalArgumentException("Search criteria cannot be null");
        }
        if (pageable == null) {
            throw new IllegalArgumentException("Pageable cannot be null");
        }

        boolean hasKeyword =
                criteria.getKeyword() != null && !criteria.getKeyword().trim().isEmpty();
        boolean hasValueFilter =
                criteria.getValueMin() != null
                        || criteria.getValueMax() != null
                        || criteria.getValueExact() != null;
        boolean hasOwnershipFilter = criteria.getOwnershipStatus() != null;
        boolean sortInMemory =
                pageable.getSort().stream()
                        .anyMatch(
                                order -> IN_MEMORY_ASSET_SORT_FIELDS.contains(order.getProperty()));

        if (hasKeyword || hasValueFilter || hasOwnershipFilter || sortInMemory) {
            // Name and quantity are encrypted; value and ownership status depend on quantity.
            // These filters and value/name sorting cannot run at the DB level. Fetch all
            // assets matching the non-encrypted criteria, decrypt, then filter/sort/paginate here.
            Specification<Asset> spec = AssetSpecification.buildSpecification(userId, criteria);
            List<AssetResponse> results =
                    assetRepository.findAll(spec).stream()
                            .map(asset -> toResponseWithDecryption(asset))
                            .collect(Collectors.toList());

            if (hasOwnershipFilter) {
                String status = criteria.getOwnershipStatus().name();
                results =
                        results.stream()
                                .filter(response -> status.equals(response.getOwnershipStatus()))
                                .collect(Collectors.toList());
            }

            if (hasKeyword) {
                String keyword = criteria.getKeyword();
                boolean keywordRegex = criteria.isKeywordRegex();
                results =
                        results.stream()
                                .filter(
                                        response ->
                                                org.openfinance.util.RegexSearchUtil.matchesAny(
                                                        keyword,
                                                        keywordRegex,
                                                        response.getName(),
                                                        response.getSymbol(),
                                                        response.getNotes(),
                                                        response.getBrand(),
                                                        response.getModel(),
                                                        response.getSerialNumber()))
                                .collect(Collectors.toList());
            }

            results =
                    results.stream()
                            .filter(
                                    res ->
                                            AmountComparison.matches(
                                                    comparisonValue(
                                                            res, criteria.getAmountCurrencyMode()),
                                                    criteria.getValueMin(),
                                                    criteria.getValueMax(),
                                                    criteria.getValueExact()))
                            .collect(Collectors.toList());

            if (pageable.isUnpaged()) return new PageImpl<>(results);

            // Sort in-memory (name/value are encrypted or computed; other fields handled too).
            Comparator<AssetResponse> comparator =
                    buildAssetComparator(pageable.getSort(), criteria.getAmountCurrencyMode());
            if (comparator != null) {
                results = new ArrayList<>(results);
                results.sort(
                        comparator.thenComparing(
                                AssetResponse::getId,
                                Comparator.nullsLast(Comparator.naturalOrder())));
            }

            int start = (int) pageable.getOffset();
            int end = Math.min(start + pageable.getPageSize(), results.size());
            List<AssetResponse> pageContent =
                    start <= end ? results.subList(start, end) : List.of();

            log.debug(
                    "In-memory asset filter/sort: {} total, offset {}, size {} ({})",
                    results.size(),
                    start,
                    pageable.getPageSize(),
                    pageContent.size());

            return new PageImpl<>(new ArrayList<>(pageContent), pageable, results.size());
        }

        // Fast path: no encrypted-field filtering/sorting → push everything to the DB
        Specification<Asset> spec = AssetSpecification.buildSpecification(userId, criteria);

        // Execute paginated query
        Page<Asset> assetPage = assetRepository.findAll(spec, pageable);

        log.debug(
                "Found {} assets (page {}/{})",
                assetPage.getNumberOfElements(),
                assetPage.getNumber() + 1,
                assetPage.getTotalPages());

        // Decrypt and map to responses (preserving pagination metadata)
        return assetPage.map(asset -> toResponseWithDecryption(asset));
    }

    @Transactional(readOnly = true)
    public PortfolioTotals.Assets totals(Long userId, AssetSearchCriteria criteria) {
        return PortfolioTotalsCalculator.assets(
                searchAssets(userId, criteria, Pageable.unpaged()).getContent(),
                defaultCurrencyProvider.resolveForUser(userId));
    }

    /**
     * Sort fields that must be handled in-memory because they are AES-encrypted ({@code name},
     * {@code quantity}, {@code purchasePrice}) or computed from encrypted fields ({@code
     * totalValue}, {@code valueInBaseCurrency}, {@code unrealizedGain}, {@code gainPercentage}).
     */
    private static final Set<String> IN_MEMORY_ASSET_SORT_FIELDS =
            Set.of(
                    "name",
                    "quantity",
                    "purchasePrice",
                    "currentPrice",
                    "totalValue",
                    "valueInBaseCurrency",
                    "unrealizedGain",
                    "gainPercentage");

    private static BigDecimal comparisonValue(AssetResponse res, AmountCurrencyMode mode) {
        return AmountComparison.select(
                res.getTotalValue(),
                res.getCurrency(),
                res.getValueInBaseCurrency(),
                res.getBaseCurrency(),
                res.getIsConverted(),
                mode);
    }

    private static BigDecimal comparisonAmount(
            AssetResponse res, BigDecimal amount, AmountCurrencyMode mode) {
        return AmountComparison.atRate(
                amount,
                res.getCurrency(),
                res.getBaseCurrency(),
                res.getExchangeRate(),
                res.getIsConverted(),
                mode);
    }

    /**
     * Builds an in-memory comparator from the requested sort orders. Supports value (compared in
     * the selected currency), {@code name} (case-insensitive), {@code unrealizedGain}, {@code
     * purchaseDate} and {@code createdAt}. Returns {@code null} when no supported sort order is
     * present.
     */
    private static Comparator<AssetResponse> buildAssetComparator(
            Sort sort, AmountCurrencyMode mode) {
        Comparator<AssetResponse> comparator = null;
        for (Sort.Order order : sort) {
            Comparator<AssetResponse> next;
            switch (order.getProperty()) {
                case "id":
                    next =
                            Comparator.comparing(
                                    AssetResponse::getId,
                                    Comparator.nullsLast(Comparator.naturalOrder()));
                    break;
                case "currentPrice":
                case "purchasePrice":
                case "unrealizedGain":
                    next =
                            AmountComparison.comparator(
                                    res ->
                                            comparisonAmount(
                                                    res,
                                                    switch (order.getProperty()) {
                                                        case "currentPrice" -> res
                                                                .getCurrentPrice();
                                                        case "purchasePrice" -> res
                                                                .getPurchasePrice();
                                                        default -> res.getUnrealizedGain();
                                                    },
                                                    mode),
                                    order.isAscending());
                    comparator = comparator == null ? next : comparator.thenComparing(next);
                    continue;
                case "totalValue":
                case "valueInBaseCurrency":
                    next =
                            AmountComparison.comparator(
                                    res -> comparisonValue(res, mode), order.isAscending());
                    comparator = comparator == null ? next : comparator.thenComparing(next);
                    continue;
                case "quantity":
                    next =
                            Comparator.comparing(
                                    AssetResponse::getQuantity,
                                    Comparator.nullsLast(Comparator.naturalOrder()));
                    break;
                case "gainPercentage":
                    next =
                            Comparator.comparing(
                                    AssetResponse::getGainPercentage,
                                    Comparator.nullsLast(Comparator.naturalOrder()));
                    break;
                case "name":
                    next =
                            Comparator.<AssetResponse, String>comparing(
                                    res -> res.getName() == null ? "" : res.getName(),
                                    String.CASE_INSENSITIVE_ORDER);
                    break;
                case "purchaseDate":
                    next =
                            Comparator.comparing(
                                    AssetResponse::getPurchaseDate,
                                    Comparator.nullsLast(Comparator.naturalOrder()));
                    break;
                case "createdAt":
                    next =
                            Comparator.comparing(
                                    AssetResponse::getCreatedAt,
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
     * Retrieves all assets for a specific account.
     *
     * <p>Returns all assets linked to the specified account with decrypted data.
     *
     * <p>Requirement REQ-2.6.2: Retrieve assets by account
     *
     * @param accountId the ID of the account
     * @param userId the ID of the user (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of assets with decrypted data and calculated fields (may be empty)
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public List<AssetResponse> getAssetsByAccountId(Long accountId, Long userId) {
        log.debug("Retrieving assets for account {}: userId={}", accountId, userId);

        if (accountId == null) {
            throw new IllegalArgumentException("Account ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        // Validate account ownership
        validateAccountOwnership(accountId, userId);

        // Fetch assets for account
        List<Asset> assets = assetRepository.findByUserIdAndAccountId(userId, accountId);

        log.debug("Found {} assets for account {} (userId={})", assets.size(), accountId, userId);

        // Decrypt and map to responses with calculated fields
        return assets.stream()
                .map(asset -> toResponseWithDecryption(asset))
                .collect(Collectors.toList());
    }

    /**
     * Retrieves all assets of a specific type for a user.
     *
     * <p>Useful for filtering portfolio by asset type (stocks, crypto, bonds, etc.).
     *
     * <p>Requirement REQ-2.6.3: Filter assets by type
     *
     * @param userId the ID of the user
     * @param type the asset type to filter by
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of assets of the specified type (may be empty)
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public List<AssetResponse> getAssetsByType(Long userId, AssetType type) {
        log.debug("Retrieving assets of type {} for user {}", type, userId);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (type == null) {
            throw new IllegalArgumentException("Asset type cannot be null");
        }
        // Fetch assets by type
        List<Asset> assets = assetRepository.findByUserIdAndType(userId, type);

        log.debug("Found {} assets of type {} for user {}", assets.size(), type, userId);

        // Decrypt and map to responses with calculated fields
        return assets.stream()
                .map(asset -> toResponseWithDecryption(asset))
                .collect(Collectors.toList());
    }

    /**
     * Calculates total portfolio value grouped by currency.
     *
     * <p>Returns a map of currency code to total value in that currency. Iterates through all
     * assets to identify unique currencies and calculate totals.
     *
     * <p>Requirement REQ-2.6.3: Calculate total portfolio value
     *
     * <p>Requirement REQ-2.8: Multi-currency support
     *
     * @param userId the ID of the user
     * @return map of currency code to total asset value (may be empty)
     * @throws IllegalArgumentException if userId is null
     */
    @Transactional(readOnly = true)
    public Map<String, BigDecimal> getTotalValueByCurrency(Long userId) {
        log.debug("Calculating total asset value by currency for user {}", userId);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Get all assets to determine currencies
        List<Asset> assets = assetRepository.findByUserId(userId);

        // Group by currency and sum values
        Map<String, BigDecimal> valuesByCurrency =
                assets.stream()
                        .filter(asset -> asset.getSoldDate() == null)
                        .filter(
                                asset ->
                                        asset.getAcquisitionType()
                                                != org.openfinance.entity.AcquisitionType.PLANNED)
                        .collect(
                                Collectors.groupingBy(
                                        Asset::getCurrency,
                                        Collectors.reducing(
                                                BigDecimal.ZERO,
                                                Asset::getTotalValue,
                                                BigDecimal::add)));

        return valuesByCurrency;
    }

    /**
     * Calculates total portfolio cost basis grouped by currency.
     *
     * <p>Returns a map of currency code to total cost basis in that currency. Iterates through all
     * assets to identify unique currencies and calculate totals.
     *
     * <p>Requirement REQ-2.6.3: Calculate total cost basis
     *
     * @param userId the ID of the user
     * @return map of currency code to total cost basis (may be empty)
     * @throws IllegalArgumentException if userId is null
     */
    @Transactional(readOnly = true)
    public Map<String, BigDecimal> getTotalCostByCurrency(Long userId) {
        log.debug("Calculating total cost basis by currency for user {}", userId);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        // Get all assets to determine currencies
        List<Asset> assets = assetRepository.findByUserId(userId);

        assets.forEach(asset -> asset.setCapitalizedCost(capitalizedCost(asset)));
        // Group by currency and sum costs
        Map<String, BigDecimal> costsByCurrency =
                assets.stream()
                        .filter(asset -> asset.getSoldDate() == null)
                        .filter(
                                asset ->
                                        asset.getAcquisitionType()
                                                != org.openfinance.entity.AcquisitionType.PLANNED)
                        .collect(
                                Collectors.groupingBy(
                                        Asset::getCurrency,
                                        Collectors.reducing(
                                                BigDecimal.ZERO,
                                                Asset::getTotalCost,
                                                BigDecimal::add)));

        return costsByCurrency;
    }

    /**
     * Returns a lightweight summary list of assets for the given user.
     *
     * <p>This method is optimised for high-volume list use-cases where only the most essential
     * asset fields are required. It maps results to the smaller {@link AssetSummaryResponse}
     * projection, avoiding the full currency-conversion metadata, calculated portfolio fields, and
     * physical-asset field resolution that {@link #toResponseWithDecryption} performs.
     *
     * <p>Requirement TASK-14.1.3: Sparse fieldsets / summary projection.
     *
     * @param userId the ID of the user
     * @param encryptionKey the AES-256 encryption key for decrypting asset names
     * @return list of lightweight asset summaries (may be empty)
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public List<AssetSummaryResponse> getAssetsSummary(Long userId) {
        log.debug("Retrieving asset summaries for user {}", userId);

        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        List<Asset> assets = assetRepository.findByUserId(userId);

        log.debug("Found {} assets for summary (userId={})", assets.size(), userId);

        return assets.stream()
                .map(
                        asset -> {
                            // Name already decrypted by JPA converter
                            String decryptedName = asset.getName();
                            BigDecimal totalValue =
                                    (asset.getQuantity() != null && asset.getCurrentPrice() != null)
                                            ? asset.getTotalValue()
                                            : null;
                            return AssetSummaryResponse.builder()
                                    .id(asset.getId())
                                    .name(decryptedName)
                                    .symbol(asset.getSymbol())
                                    .type(asset.getType() != null ? asset.getType().name() : null)
                                    .quantity(asset.getQuantity())
                                    .currency(asset.getCurrency())
                                    .currentPrice(asset.getCurrentPrice())
                                    .totalValue(totalValue)
                                    .build();
                        })
                .collect(Collectors.toList());
    }

    /**
     * Validates that the specified account exists and belongs to the user.
     *
     * @param accountId the account ID to validate
     * @param userId the user ID to check ownership
     * @throws AccountNotFoundException if account not found or doesn't belong to user
     */
    private void validateAccountOwnership(Long accountId, Long userId) {
        accountRepository
                .findByIdAndUserId(accountId, userId)
                .orElseThrow(() -> AccountNotFoundException.byIdAndUser(accountId, userId));
    }

    /**
     * Helper method to decrypt sensitive fields and map to response DTO.
     *
     * <p>The AssetMapper automatically populates calculated fields (totalValue, totalCost,
     * unrealizedGain, gainPercentage, holdingDays, depreciatedValue, conditionAdjustedValue,
     * isPhysical, isWarrantyValid) via its @AfterMapping method.
     *
     * @param asset the asset entity with encrypted fields
     * @param encryptionKey the encryption key for decryption
     * @return the asset response with decrypted fields and calculated values
     */
    /** Cost of an owned position, including its active capitalized expenditure. */
    @Transactional(readOnly = true)
    public BigDecimal getCostBasis(Asset asset) {
        return asset.getQuantity().multiply(asset.getPurchasePrice()).add(capitalizedCost(asset));
    }

    private BigDecimal capitalizedCost(Asset asset) {
        if (asset.getType() == AssetType.REAL_ESTATE) {
            return realEstateRepository
                    .findByAssetIdAndUserId(asset.getId(), asset.getUserId())
                    .map(
                            property ->
                                    org.openfinance.util.CapitalizedCosts.total(
                                                    transactionRepository
                                                            .findByRealEstateIdAndUserId(
                                                                    property.getId(),
                                                                    asset.getUserId()))
                                            .add(
                                                    org.openfinance.util.CapitalizedCosts
                                                            .directFunding(
                                                                    liabilityTrancheRepository
                                                                            .findByRealEstateIdAndUserId(
                                                                                    property
                                                                                            .getId(),
                                                                                    asset
                                                                                            .getUserId()))))
                    .orElse(BigDecimal.ZERO);
        }
        if (!asset.isPhysical()) return BigDecimal.ZERO;
        return org.openfinance.util.CapitalizedCosts.total(
                transactionRepository.findByAssetIdAndUserId(asset.getId(), asset.getUserId()));
    }

    private AssetResponse toResponseWithDecryption(Asset asset) {
        BigDecimal increase = BigDecimal.ZERO;
        Position position = null;
        boolean inferredCost = false;
        if (canReadSensitiveFields()) {
            if (asset.isPhysical()) {
                List<Transaction> movements =
                        transactionRepository.findByAssetIdAndUserId(
                                asset.getId(), asset.getUserId());
                asset.setCapitalizedCost(org.openfinance.util.CapitalizedCosts.total(movements));
                increase =
                        asset.usesAutomaticValuation() && asset.getAutomaticIncrease() != null
                                ? asset.getAutomaticIncrease()
                                : PhysicalAssetTimeline.totalIncrease(
                                        movements, ReportingClock.today());
            } else {
                asset.setCapitalizedCost(capitalizedCost(asset));
            }
            if (asset.getImportOpeningQuantity() != null
                    && asset.getType() != AssetType.REAL_ESTATE) {
                List<Transaction> entries =
                        transactionRepository.findByAssetIdAndUserId(
                                asset.getId(), asset.getUserId());
                List<Transaction> movements =
                        InvestmentTransfer.withCosts(asset, entries, transactionRepository);
                inferredCost = movements != entries;
                position = InvestmentHoldings.at(asset, movements, LocalDate.MAX);
                asset.setRemainingReceivedValue(position.remainingReceivedValue());
            }
        }
        // Map to response first (mapper will populate calculated fields automatically)
        AssetResponse response = assetMapper.toResponse(asset);
        if (asset.isPhysical()) {
            response.setAutomaticIncrease(increase);
            response.setDepreciationRate(asset.depreciation().annualRate());
            response.setResidualPercent(asset.depreciation().residualPercent());
            BigDecimal basis = asset.automaticBasis();
            if (basis != null
                    && (basis.signum() > 0 || asset.usesAutomaticValuation())
                    && response.getConditionAdjustedValue() != null) {
                response.setDepreciationBasis(basis);
                if (asset.usesAutomaticValuation())
                    response.setAutomaticValue(response.getConditionAdjustedValue().add(increase));
            }
            if (asset.getValuationEffectiveDate() == null && asset.getValuationRecordedAt() != null)
                response.setValuationEffectiveDate(
                        ReportingClock.dateOf(asset.getValuationRecordedAt()));
        }
        if (position != null) {
            response.setRealizedGain(position.realizedGain());
            if (inferredCost
                    && asset.getAcquisitionType() == AcquisitionType.PURCHASE
                    && position.quantity().signum() > 0
                    && position.quantity().compareTo(asset.getQuantity()) == 0) {
                // Older imports may still store the portfolio quote as the per-unit cost.
                // Reading an asset must never rewrite its purchase or ledger entries.
                BigDecimal cost = position.cost();
                BigDecimal gain = asset.getTotalValue().subtract(cost);
                response.setPurchasePrice(
                        cost.divide(position.quantity(), 18, RoundingMode.HALF_UP));
                response.setTotalCost(cost);
                response.setPerformanceBasis(cost);
                response.setUnrealizedGain(gain);
                response.setGainPercentage(
                        cost.signum() == 0 ? null : gain.divide(cost, 4, RoundingMode.HALF_UP));
            }
        }
        response.setInvestmentTracked(
                asset.getType() != AssetType.REAL_ESTATE
                        && (asset.getImportSource() != null
                                || asset.getImportOpeningQuantity() != null));
        boolean closed =
                asset.getSoldDate() != null
                        || (!asset.isPhysical()
                                && asset.getType() != AssetType.REAL_ESTATE
                                && response.isInvestmentTracked()
                                && asset.getQuantity().signum() == 0);
        response.setArchivedOn(asset.getArchivedOn());
        response.setIsActive(!closed);
        response.setOwnershipStatus(
                closed
                        ? "CLOSED"
                        : asset.getAcquisitionType()
                                        == org.openfinance.entity.AcquisitionType.PLANNED
                                ? "PLANNED"
                                : "OWNED");
        if (!closed && asset.getArchivedOn() != null) response.setOwnershipStatus("ARCHIVED");
        if (asset.getSaleTransactionId() != null) {
            transactionRepository
                    .findByIdAndUserId(asset.getSaleTransactionId(), asset.getUserId())
                    .ifPresent(
                            sale -> {
                                response.setSaleProceeds(sale.getAmount());
                                response.setRealizedGain(
                                        asset.getPerformanceBasis() == null
                                                ? null
                                                : sale.getAmount()
                                                        .subtract(asset.getPerformanceBasis()));
                            });
        }
        if (asset.getType() == AssetType.REAL_ESTATE) {
            realEstateRepository
                    .findByAssetIdAndUserId(asset.getId(), asset.getUserId())
                    .ifPresent(
                            property -> {
                                response.setIsActive(
                                        property.isActive() && property.getSoldDate() == null);
                                response.setRealEstateId(property.getId());
                                if (!property.isActive() && property.getSoldDate() == null)
                                    response.setOwnershipStatus("ARCHIVED");
                            });
        }

        // Standardize: if no key, return response with encrypted/null fields
        if (!canReadSensitiveFields()) {
            return response;
        }

        // Fields already decrypted by JPA converter — just set them on response
        response.setName(asset.getName());
        response.setNotes(asset.getNotes());
        response.setSerialNumber(asset.getSerialNumber());
        response.setBrand(asset.getBrand());
        response.setModel(asset.getModel());

        // Account name already decrypted by JPA converter
        log.debug(
                "Asset account relationship: accountId={}, account={}",
                asset.getAccountId(),
                asset.getAccount());
        if (asset.getAccount() != null && asset.getAccount().getName() != null) {
            response.setAccountName(asset.getAccount().getName());
        } else if (asset.getAccountId() != null) {
            log.warn(
                    "Account relationship not loaded for asset id={}, accountId={}",
                    asset.getId(),
                    asset.getAccountId());
        }

        // Populate currency conversion metadata (Requirement REQ-3.2, REQ-3.5)
        populateConversionFields(
                response, asset.getUserId(), asset.getCurrency(), response.getTotalValue());

        return response;
    }

    /**
     * Populates currency conversion metadata fields on an AssetResponse.
     *
     * <p>Fetches the user's base currency from the database, then attempts to convert the asset's
     * {@code totalValue} to the base currency using {@link ExchangeRateService}. On failure, falls
     * back to the native amount with {@code isConverted=false}.
     *
     * <p>Also performs secondary currency conversion when the user has a secondary currency
     * configured and it differs from the native currency.
     *
     * <p>Requirement REQ-3.2: AssetService populates conversion fields
     *
     * <p>Requirement REQ-3.5: Graceful fallback when conversion unavailable
     *
     * <p>Requirement REQ-3.6: isConverted semantics
     *
     * <p>Requirement REQ-4.2, REQ-4.5: Secondary conversion logic
     *
     * @param response the response DTO to populate
     * @param userId the asset owner's user ID
     * @param nativeCurrency the asset's native currency code (ISO 4217)
     * @param nativeValue the native total value
     */
    private void populateConversionFields(
            AssetResponse response,
            Long userId,
            String nativeCurrency,
            java.math.BigDecimal nativeValue) {
        CurrencyConversionHelper.ConversionResult r =
                currencyConversionHelper.convert(
                        userId, nativeCurrency, nativeValue, true, null, "asset");
        response.setBaseCurrency(r.baseCurrency());
        response.setValueInBaseCurrency(r.amountInBaseCurrency());
        response.setExchangeRate(r.exchangeRate());
        response.setIsConverted(r.converted());
        if (r.secondaryCurrency() != null) {
            response.setSecondaryCurrency(r.secondaryCurrency());
            response.setValueInSecondaryCurrency(r.amountInSecondaryCurrency());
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

    private boolean historicalInputsChanged(AssetResponse before, Asset after) {
        return after.getType() == AssetType.REAL_ESTATE
                || !after.sameReceivedValue(before.getReceivedValue())
                || before.getType() != after.getType()
                || before.getAcquisitionType() != after.getAcquisitionType()
                || !java.util.Objects.equals(before.getAccountId(), after.getAccountId())
                || !java.util.Objects.equals(before.getCurrency(), after.getCurrency())
                || (!after.isPhysical()
                        && !java.util.Objects.equals(before.getSymbol(), after.getSymbol()))
                || !java.util.Objects.equals(before.getPurchaseDate(), after.getPurchaseDate())
                || before.getQuantity().compareTo(after.getQuantity()) != 0
                || before.getPurchasePrice().compareTo(after.getPurchasePrice()) != 0;
    }

    /**
     * Invalidates net worth snapshots from {@code fromDate} onward (up to today). Called after any
     * asset write so the dashboard chart rebuilds affected months.
     */
    private void invalidateSnapshotsFrom(Long userId, LocalDate fromDate) {
        if (fromDate != null) {
            netWorthRepository.deleteByUserIdAndSnapshotDateBetween(
                    userId, fromDate.withDayOfMonth(1), ReportingClock.today());
        }
    }

    private Long resolveCurrencyId(String currencyCode) {
        if (currencyCode == null || currencyCode.isBlank()) return null;
        return currencyRepository
                .findByCode(currencyCode)
                .map(org.openfinance.entity.Currency::getId)
                .orElse(null);
    }

    private void indexAssetSearchTokens(Asset asset, String name) {
        try {
            SecretKey key = EncryptionContext.getKey();
            if (key == null) {
                return;
            }
            SecretKey searchKey = searchTokenService.deriveSearchKey(key);
            searchTokenService.indexEntity(
                    asset.getUserId(),
                    "ASSET",
                    asset.getId(),
                    java.util.List.<String[]>of(new String[] {"name", name}),
                    searchKey);
        } catch (Exception e) {
            log.warn("Failed to index asset {} search tokens: {}", asset.getId(), e.getMessage());
        }
    }

    private boolean canReadSensitiveFields() {
        return !encryptionProperties.isEnabled() || EncryptionContext.getKey() != null;
    }
}
