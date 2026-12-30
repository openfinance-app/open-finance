package org.openfinance.service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.time.temporal.ChronoUnit;
import java.util.Comparator;
import java.util.List;
import java.util.Set;
import java.util.stream.Collectors;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.openfinance.dto.AmountCurrencyMode;
import org.openfinance.dto.AssetRequest;
import org.openfinance.dto.AssetResponse;
import org.openfinance.dto.PortfolioTotals;
import org.openfinance.dto.PropertyEquityResponse;
import org.openfinance.dto.PropertyROIResponse;
import org.openfinance.dto.RealEstatePropertyRequest;
import org.openfinance.dto.RealEstatePropertyResponse;
import org.openfinance.dto.RealEstateSearchCriteria;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.EntityType;
import org.openfinance.entity.Liability;
import org.openfinance.entity.LiabilityTranche;
import org.openfinance.entity.OperationType;
import org.openfinance.entity.PropertyType;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.RealEstateValueHistory;
import org.openfinance.entity.TrancheStatus;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.exception.LiabilityNotFoundException;
import org.openfinance.exception.RealEstatePropertyNotFoundException;
import org.openfinance.mapper.RealEstateMapper;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.LiabilityTrancheRepository;
import org.openfinance.repository.NetWorthRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.RealEstateValueHistoryRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.service.history.ReversibleOperation;
import org.openfinance.specification.RealEstateSpecification;
import org.openfinance.util.AmountComparison;
import org.openfinance.util.FrenchPropertyMarket;
import org.openfinance.util.MathConstants;
import org.openfinance.util.MoneyPrecision;
import org.openfinance.util.PropertyValuationHistory;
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
 * Service layer for managing real estate properties.
 *
 * <p>This service handles business logic for property CRUD operations, including:
 *
 * <ul>
 *   <li>Creating new properties with encrypted sensitive fields
 *   <li>Updating existing properties
 *   <li>Correcting mistaken records and recording dated changes in ownership
 *   <li>Retrieving properties with decrypted data and calculated fields
 *   <li>Property equity calculations (value - mortgage balance)
 *   <li>Return on Investment (ROI) calculations
 *   <li>Property value estimations
 * </ul>
 *
 * <p><strong>Security Note:</strong> The {@code name}, {@code address}, {@code purchasePrice},
 * {@code currentValue}, {@code rentalIncome}, {@code notes}, and {@code documents} fields are
 * encrypted before storing in the database and decrypted when reading. The encryption key must be
 * provided by the caller (typically from the user's session after authentication).
 *
 * <p>Requirement REQ-2.16: Real Estate & Physical Assets - Property management
 *
 * <p>Requirement REQ-2.16.1: Track property details (name, type, address, values)
 *
 * <p>Requirement REQ-2.16.2: Calculate property equity and ROI
 *
 * <p>Requirement REQ-2.18: Data encryption at rest for sensitive fields
 *
 * <p>Requirement REQ-3.2: Authorization - Users can only access their own properties
 *
 * @see org.openfinance.entity.RealEstateProperty
 * @see org.openfinance.dto.RealEstatePropertyRequest
 * @see org.openfinance.dto.RealEstatePropertyResponse
 */
@Service
@Transactional
@RequiredArgsConstructor
@Slf4j
public class RealEstateService {

    private final RealEstateRepository realEstateRepository;
    private final RealEstateValueHistoryRepository valueHistoryRepository;
    private final org.openfinance.repository.PropertyStatusHistoryRepository
            propertyStatusHistoryRepository;
    private final LiabilityRepository liabilityRepository;
    private final LiabilityTrancheRepository liabilityTrancheRepository;
    private final CurrencyRepository currencyRepository;
    private final RealEstateMapper realEstateMapper;
    private final EncryptionService encryptionService;
    private final AssetService assetService;
    private final OwnershipRemovalPolicy removalPolicy;
    private final AttachmentService attachmentService;
    private final AssetFinancingService assetFinancingService;
    private final org.openfinance.repository.TransactionRepository transactionRepository;
    private final UserRepository userRepository;
    private final ExchangeRateService exchangeRateService;
    private final NetWorthRepository netWorthRepository;
    private final OperationHistoryService operationHistoryService;
    private final SearchTokenService searchTokenService;
    private final DefaultCurrencyProvider defaultCurrencyProvider;
    private final CurrencyConversionHelper currencyConversionHelper;

    // Constants for calculations
    private static final int SCALE = 4; // Decimal precision for financial calculations
    private static final int MONTHS_PER_YEAR = 12;

    /**
     * Creates a new real estate property for the specified user.
     *
     * <p>Sensitive fields (name, address, purchasePrice, currentValue, rentalIncome, notes,
     * documents) are encrypted before storing in the database. If a mortgageId is provided,
     * validates that the mortgage exists and belongs to the user.
     *
     * <p>Requirement REQ-2.16.1: Create new property with encrypted sensitive data
     *
     * <p>Requirement REQ-2.16.2: Link property to mortgage (optional)
     *
     * @param userId the ID of the user creating the property
     * @param request the property creation request containing property details
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the created property with decrypted data and calculated fields
     * @throws IllegalArgumentException if userId, request, or encryptionKey is null
     * @throws LiabilityNotFoundException if mortgageId is provided but mortgage not found or
     *     doesn't belong to user
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "netWorthSummary",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        key = "#userId"),
                @CacheEvict(value = "portfolioPerformance", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.REAL_ESTATE,
            operation = OperationType.CREATE,
            userArgument = 0,
            idArgument = -1)
    public RealEstatePropertyResponse createProperty(
            Long userId, RealEstatePropertyRequest request) {
        return createPropertyInternal(userId, request, null);
    }

    /** Internal conversion path: reuse the holding rather than create a second asset. */
    public RealEstatePropertyResponse createPropertyFromImportedAsset(
            Long userId, RealEstatePropertyRequest request, Long assetId) {
        return createPropertyInternal(userId, request, assetId);
    }

    private RealEstatePropertyResponse createPropertyInternal(
            Long userId, RealEstatePropertyRequest request, Long importedAssetId) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Property request cannot be null");
        }
        log.debug(
                "Creating property for user {}: type={}, currency={}",
                userId,
                request.getPropertyType(),
                request.getCurrency());

        // Validate mortgage ownership if mortgageId is provided
        if (request.getMortgageId() != null) {
            validateMortgageOwnership(request.getMortgageId(), userId);
            if (realEstateRepository.findByMortgageId(request.getMortgageId()).stream()
                    .anyMatch(p -> p.isActive() && p.getId() != null)) {
                throw new org.openfinance.exception.InvalidTransactionException(
                        "This mortgage already has a primary property; use explicit asset financing allocations for shared debt");
            }
        }

        // Map request to entity
        RealEstateProperty property = realEstateMapper.toEntity(request);
        property.setActive(request.isActive());
        if (property.getAcquisitionType() == null)
            property.setAcquisitionType(org.openfinance.entity.AcquisitionType.PURCHASE);
        property.setUserId(userId);
        property.setCurrencyId(resolveCurrencyId(property.getCurrency()));

        // Encrypt sensitive fields (Requirement 2.18: Encryption at rest)
        encryptProperty(property, request);

        // Save to database
        RealEstateProperty savedProperty = realEstateRepository.save(property);
        if (!savedProperty.isActive()) recordOwnershipStatus(savedProperty, ReportingClock.today());

        // Sync with Assets module (Requirement: Real Estate appearing in Net Worth)
        try {
            if (importedAssetId == null) {
                createLinkedAsset(userId, savedProperty, request);
            } else {
                assetService.convertImportedPropertyAsset(importedAssetId, userId, request);
                savedProperty.setAssetId(importedAssetId);
            }
            // Save again to persist the assetId
            savedProperty = realEstateRepository.save(savedProperty);
        } catch (Exception e) {
            log.error(
                    "Failed to sync real estate property {} with assets: {}",
                    savedProperty.getId(),
                    e.getMessage());
            // We don't rollback the property creation, but we log the error.
            // Ideally, this should be transactional so it rolls back, but for now we
            // proceed.
            // Since the method is @Transactional, it SHOULD rollback if we throw
            // RuntimeException.
            throw new RuntimeException("Failed to create linked asset for real estate property", e);
        }
        log.info(
                "Property created successfully: id={}, userId={}, type={}",
                savedProperty.getId(),
                userId,
                savedProperty.getPropertyType());
        indexPropertySearchTokens(savedProperty, request.getName(), request.getAddress());

        // Acquisition is the implicit opening value. Only a supplied appraisal starts a period.
        if (request.getCurrentValue() != null
                && savedProperty.getAcquisitionType() != AcquisitionType.PLANNED)
            recordValueHistory(savedProperty, request.getCurrentValue());
        invalidateSnapshotsFrom(userId, savedProperty.getPurchaseDate());

        // Reload with mortgage relationship if mortgageId is set (for response
        // population)
        if (savedProperty.getMortgageId() != null) {
            savedProperty =
                    realEstateRepository
                            .findByIdAndUserId(savedProperty.getId(), userId)
                            .orElseThrow(
                                    () ->
                                            new IllegalStateException(
                                                    "Property not found after save"));
        }

        // Decrypt and return response with calculated fields
        RealEstatePropertyResponse propCreateResponse = toResponseWithDecryption(savedProperty);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.REAL_ESTATE,
                savedProperty.getId(),
                request.getName(),
                OperationType.CREATE,
                (Object) null,
                null);

        return propCreateResponse;
    }

    /**
     * Updates an existing real estate property.
     *
     * <p>Only the property owner can update the property. Sensitive fields are re-encrypted if they
     * have changed. If mortgageId is updated, validates the new mortgage ownership.
     *
     * <p>Requirement REQ-2.16.1: Update property details
     *
     * <p>Requirement REQ-3.2: Authorization check - verify property ownership
     *
     * @param propertyId the ID of the property to update
     * @param userId the ID of the user updating the property (for authorization)
     * @param request the property update request
     * @param encryptionKey the AES-256 encryption key for sensitive fields
     * @return the updated property with decrypted data and calculated fields
     * @throws RealEstatePropertyNotFoundException if property not found or doesn't belong to user
     * @throws LiabilityNotFoundException if mortgageId is provided but mortgage not found or
     *     doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "netWorthSummary",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        key = "#userId"),
                @CacheEvict(value = "portfolioPerformance", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.REAL_ESTATE,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public RealEstatePropertyResponse updateProperty(
            Long propertyId, Long userId, RealEstatePropertyRequest request) {
        return updatePropertyInternal(propertyId, userId, request, false);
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
    public RealEstatePropertyResponse completePurchasePlan(
            Long propertyId, Long userId, RealEstatePropertyRequest request) {
        return updatePropertyInternal(propertyId, userId, request, true);
    }

    private RealEstatePropertyResponse updatePropertyInternal(
            Long propertyId,
            Long userId,
            RealEstatePropertyRequest request,
            boolean completingPlan) {
        if (propertyId == null) {
            throw new IllegalArgumentException("Property ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        if (request == null) {
            throw new IllegalArgumentException("Property request cannot be null");
        }
        log.debug(
                "Updating property {}: userId={}, type={}",
                propertyId,
                userId,
                request.getPropertyType());

        // Fetch property and verify ownership (Requirement 3.2: Authorization)
        RealEstateProperty property =
                realEstateRepository
                        .findByIdAndUserId(propertyId, userId)
                        .orElseThrow(
                                () ->
                                        RealEstatePropertyNotFoundException.byIdAndUser(
                                                propertyId, userId));

        if (!completingPlan
                && property.getAcquisitionType() == AcquisitionType.PLANNED
                && request.getAcquisitionType() != null
                && request.getAcquisitionType() != AcquisitionType.PLANNED) {
            throw new InvalidTransactionException(
                    "Use Complete purchase to review funding and acquire this plan");
        }
        // Capture snapshot before update for history
        RealEstatePropertyResponse beforeSnapshot = toResponseWithDecryption(property);

        // Validate mortgage ownership if mortgageId is provided and changed
        if (request.getMortgageId() != null
                && !request.getMortgageId().equals(property.getMortgageId())) {
            validateMortgageOwnership(request.getMortgageId(), userId);
            if (realEstateRepository.findByMortgageId(request.getMortgageId()).stream()
                    .anyMatch(
                            p ->
                                    p.isActive()
                                            && !java.util.Objects.equals(p.getId(), propertyId))) {
                throw new org.openfinance.exception.InvalidTransactionException(
                        "This mortgage already has a primary property; use explicit asset financing allocations for shared debt");
            }
        }

        // Capture old currentValue and purchase date before overwriting, for change
        // detection
        String oldEncryptedValue = property.getCurrentValue();
        LocalDate oldPurchaseDate = property.getPurchaseDate();
        boolean wasActive = property.isActive();
        boolean currencyChanged =
                request.getCurrency() != null
                        && !request.getCurrency().equalsIgnoreCase(property.getCurrency());
        List<LiabilityTranche> capitalizedDraws =
                liabilityTrancheRepository.findByRealEstateIdAndUserId(propertyId, userId).stream()
                        .filter(
                                t ->
                                        t.getStatus() == TrancheStatus.DRAWN
                                                && t.getReversedDate() == null)
                        .filter(
                                t ->
                                        t.getCapitalizedAmount() != null
                                                && t.getCapitalizedAmount().signum() > 0)
                        .toList();

        if (currencyChanged
                && (!capitalizedDraws.isEmpty()
                        || !transactionRepository
                                .findByRealEstateIdAndUserId(propertyId, userId)
                                .isEmpty())) {
            throw new org.openfinance.exception.InvalidTransactionException(
                    "Reverse property cost movements before correcting its currency");
        }
        if (request.getPurchaseDate() != null
                && (capitalizedDraws.stream()
                                .anyMatch(t -> t.getDrawnDate().isBefore(request.getPurchaseDate()))
                        || transactionRepository
                                .findByRealEstateIdAndUserId(propertyId, userId)
                                .stream()
                                .filter(
                                        tx ->
                                                tx.getMovementType()
                                                                == org.openfinance.entity
                                                                        .MovementType
                                                                        .CAPITAL_IMPROVEMENT
                                                        || tx.getMovementType()
                                                                == org.openfinance.entity
                                                                        .MovementType.MAINTENANCE)
                                .anyMatch(
                                        tx -> tx.getDate().isBefore(request.getPurchaseDate())))) {
            throw new InvalidTransactionException(
                    "Acquisition cannot follow an existing property cost movement");
        }
        if (completingPlan) {
            // Older versions wrote a zero placeholder on the day a plan was entered.
            valueHistoryRepository.deleteAll(
                    valueHistoryRepository
                            .findByPropertyIdAndUserIdOrderByEffectiveDateAsc(propertyId, userId)
                            .stream()
                            .filter(
                                    row ->
                                            !row.isAdjustment()
                                                    && row.getMarketIndex() == null
                                                    && new BigDecimal(row.getRecordedValue())
                                                                    .signum()
                                                            == 0)
                            .toList());
        } else if (property.getAcquisitionType() != AcquisitionType.PLANNED
                && property.getSoldDate() == null) {
            prepareValuationsForEdit(property, request);
        }
        // Update entity fields (MapStruct will skip null values)
        realEstateMapper.updateEntityFromRequest(request, property);
        property.setActive(request.activeOrDefault(wasActive));
        if (wasActive != property.isActive())
            recordOwnershipStatus(property, ReportingClock.today());
        if (request.isMortgageIdPresent() || request.getMortgageId() != null) {
            property.setMortgageId(request.getMortgageId());
            property.setMortgage(null);
        }
        property.setCurrencyId(resolveCurrencyId(property.getCurrency()));

        // Re-encrypt sensitive fields
        encryptProperty(property, request);

        // Save updated property
        RealEstateProperty updatedProperty = realEstateRepository.save(property);
        indexPropertySearchTokens(updatedProperty, request.getName(), request.getAddress());

        // Record value history if currentValue changed
        if (request.getCurrentValue() != null
                && updatedProperty.getAcquisitionType() != AcquisitionType.PLANNED) {
            try {
                BigDecimal oldValue =
                        (oldEncryptedValue != null && !oldEncryptedValue.isBlank())
                                ? new BigDecimal(oldEncryptedValue)
                                : null;
                if (currencyChanged
                        || oldValue == null
                        || oldValue.compareTo(request.getCurrentValue()) != 0) {
                    recordValueHistory(updatedProperty, request.getCurrentValue());
                }
            } catch (Exception e) {
                log.warn(
                        "Could not detect currentValue change for property {}: {}",
                        propertyId,
                        e.getMessage());
                // Non-fatal — still record to be safe
                recordValueHistory(updatedProperty, request.getCurrentValue());
            }
        }

        if (updatedProperty.getAssetId() != null) {
            updateLinkedAsset(userId, updatedProperty, request);
        }

        if (request.isMortgageIdPresent() || request.getMortgageId() != null) {
            assetFinancingService.synchronizePrimary(
                    userId,
                    property.getAssetId(),
                    beforeSnapshot.getMortgageId(),
                    request.getMortgageId());
        }

        log.info("Property updated successfully: id={}, userId={}", propertyId, userId);
        LocalDate newPurchaseDate = updatedProperty.getPurchaseDate();
        LocalDate cutoff =
                (oldPurchaseDate != null
                                && (newPurchaseDate == null
                                        || oldPurchaseDate.isBefore(newPurchaseDate)))
                        ? oldPurchaseDate
                        : newPurchaseDate;
        invalidateSnapshotsFrom(userId, cutoff);

        // Decrypt and return response with calculated fields
        RealEstatePropertyResponse propUpdateResponse = toResponseWithDecryption(updatedProperty);

        // Record in operation history
        operationHistoryService.record(
                userId,
                EntityType.REAL_ESTATE,
                propertyId,
                request.getName(),
                OperationType.UPDATE,
                beforeSnapshot,
                null);

        return propUpdateResponse;
    }

    /** Delete a mistaken entry across its full lifetime, including its owned mirror. */
    @Caching(
            evict = {
                @CacheEvict(
                        value = {
                            "dashboardSummary",
                            "netWorthSummary",
                            "networthAllocation",
                            "assetAllocation"
                        },
                        key = "#userId"),
                @CacheEvict(value = "portfolioPerformance", allEntries = true)
            })
    @ReversibleOperation(
            entity = EntityType.REAL_ESTATE,
            operation = OperationType.DELETE,
            userArgument = 1,
            idArgument = 0)
    public void deleteProperty(Long propertyId, Long userId) {
        if (propertyId == null) {
            throw new IllegalArgumentException("Property ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }

        RealEstateProperty property = requireProperty(propertyId, userId);
        OwnershipRemovalPolicy.Block block = removalPolicy.propertyBlock(property);
        if (block != null) block.reject();

        Long assetId = property.getAssetId();
        LocalDate start = property.getPurchaseDate();
        attachmentService.deleteEntityAttachments(EntityType.REAL_ESTATE, propertyId, userId);
        searchTokenService.removeEntity("REAL_ESTATE", propertyId);
        realEstateRepository.delete(property);
        // Release the mirror FK before removing the asset. A failure rolls back both deletions.
        realEstateRepository.flush();
        if (assetId != null) assetService.deletePropertyAsset(assetId, userId);
        invalidateSnapshotsFrom(userId, start);
        operationHistoryService.record(
                userId,
                EntityType.REAL_ESTATE,
                propertyId,
                property.getName(),
                OperationType.DELETE,
                (Object) null,
                null);
    }

    private RealEstateProperty requireProperty(Long propertyId, Long userId) {
        return realEstateRepository
                .findByIdAndUserId(propertyId, userId)
                .orElseThrow(
                        () -> RealEstatePropertyNotFoundException.byIdAndUser(propertyId, userId));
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
    @ReversibleOperation(
            entity = EntityType.REAL_ESTATE,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public void setArchived(Long propertyId, Long userId, boolean archived, LocalDate requested) {
        RealEstateProperty property = requireProperty(propertyId, userId);
        if (property.getSoldDate() != null)
            throw InvalidTransactionException.removal(
                    "SOLD", "A sold property cannot be archived or restored");
        if (property.isActive() != archived) return;
        LocalDate today = ReportingClock.today();
        LocalDate date = requested == null ? today : requested;
        LocalDate last =
                propertyStatusHistoryRepository
                        .findFirstByPropertyIdAndUserIdOrderByEffectiveDateDescIdDesc(
                                propertyId, userId)
                        .map(org.openfinance.entity.PropertyStatusHistory::getEffectiveDate)
                        .orElse(null);
        if (date.isAfter(today)
                || (last != null && date.isBefore(last))
                || (property.getAcquisitionType() != AcquisitionType.PLANNED
                        && date.isBefore(property.getPurchaseDate()))) {
            throw InvalidTransactionException.removal(
                    "date",
                    "Choose a date between the last ownership change or purchase and today");
        }
        if (!archived) restoreMirror(property, userId);
        property.setActive(!archived);
        recordOwnershipStatus(property, date);
        realEstateRepository.save(property);
        invalidateSnapshotsFrom(userId, date);
    }

    private void restoreMirror(RealEstateProperty property, Long userId) {
        if (property.getMortgageId() != null
                && realEstateRepository.findByMortgageId(property.getMortgageId()).stream()
                        .anyMatch(
                                other ->
                                        other.isActive()
                                                && !other.getId().equals(property.getId()))) {
            throw InvalidTransactionException.removal(
                    "mortgage", "This mortgage already has another active property");
        }
        // Older versions removed the mirror when the property was made inactive.
        if (property.getAssetId() == null) {
            RealEstatePropertyRequest request = new RealEstatePropertyRequest();
            request.setName(property.getName());
            request.setAddress(property.getAddress());
            request.setPurchasePrice(new BigDecimal(property.getPurchasePrice()));
            request.setCurrency(property.getCurrency());
            request.setPurchaseDate(property.getPurchaseDate());
            createLinkedAsset(userId, property, request);
        }
        indexPropertySearchTokens(property, property.getName(), property.getAddress());
    }

    /**
     * Retrieves a single property by ID with decrypted data and calculated fields.
     *
     * <p>Only the property owner can retrieve the property.
     *
     * <p>Requirement REQ-2.16.1: Retrieve property details
     *
     * <p>Requirement REQ-3.2: Authorization check - verify property ownership
     *
     * @param propertyId the ID of the property to retrieve
     * @param userId the ID of the user retrieving the property (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return the property with decrypted data and calculated fields
     * @throws RealEstatePropertyNotFoundException if property not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public RealEstatePropertyResponse getPropertyById(Long propertyId, Long userId) {
        if (propertyId == null) {
            throw new IllegalArgumentException("Property ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Retrieving property {}: userId={}", propertyId, userId);

        // Fetch property and verify ownership
        RealEstateProperty property =
                realEstateRepository
                        .findByIdAndUserIdWithMortgage(propertyId, userId)
                        .orElseThrow(
                                () ->
                                        RealEstatePropertyNotFoundException.byIdAndUser(
                                                propertyId, userId));

        // Decrypt and return response with calculated fields
        return toResponseWithDecryption(property);
    }

    /**
     * Retrieves all properties for a user with optional filtering.
     *
     * <p>Requirement REQ-2.16.1: List all properties for a user
     *
     * <p>Requirement REQ-3.2: Users can only access their own properties
     *
     * @param userId the ID of the user
     * @param propertyType optional property type filter (null = all types)
     * @param includeInactive whether to include inactive properties (default: false)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return list of properties with decrypted data and calculated fields
     * @throws IllegalArgumentException if userId or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public List<RealEstatePropertyResponse> getPropertiesByUserId(
            Long userId, PropertyType propertyType, boolean includeInactive) {
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug(
                "Retrieving properties for user {}: type={}, includeInactive={}",
                userId,
                propertyType,
                includeInactive);

        List<RealEstateProperty> properties;

        // Apply filters
        if (propertyType != null) {
            if (includeInactive) {
                properties = realEstateRepository.findByUserIdAndPropertyType(userId, propertyType);
            } else {
                properties =
                        realEstateRepository.findByUserIdAndPropertyTypeAndIsActive(
                                userId, propertyType, true);
            }
        } else {
            if (includeInactive) {
                properties = realEstateRepository.findByUserId(userId);
            } else {
                properties = realEstateRepository.findByUserIdAndIsActive(userId, true);
            }
        }

        log.debug("Found {} properties for user {}", properties.size(), userId);

        // Decrypt and convert to response DTOs
        return properties.stream()
                .filter(property -> includeInactive || property.getSoldDate() == null)
                .map(property -> toResponseWithDecryption(property))
                .collect(Collectors.toList());
    }

    /**
     * Searches properties with filters and pagination.
     *
     * <p>This method supports dynamic filtering and sorting through the search criteria. All
     * filtering is done at the database level for efficiency.
     *
     * <p><strong>Supported Filters:</strong>
     *
     * <ul>
     *   <li>keyword - Search in property name or address (case-insensitive)
     *   <li>propertyType - Filter by property type
     *   <li>currency - Filter by currency code
     *   <li>isActive - Filter by active status
     *   <li>hasMortgage - Filter by mortgage presence
     *   <li>purchaseDateFrom - Filter by purchase date >= this date
     *   <li>purchaseDateTo - Filter by purchase date <= this date
     *   <li>valueMin - Filter by minimum current value
     *   <li>valueMax - Filter by maximum current value
     *   <li>priceMin - Filter by minimum purchase price
     *   <li>priceMax - Filter by maximum purchase price
     *   <li>rentalIncomeMin - Filter by minimum rental income
     * </ul>
     *
     * @param userId the ID of the user
     * @param criteria the search criteria (all fields optional)
     * @param pageable pagination and sorting parameters (page number, size, sort)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return page of properties matching criteria with decrypted data
     * @throws IllegalArgumentException if userId, criteria, pageable, or encryptionKey is null
     */
    @Transactional(readOnly = true)
    public Page<RealEstatePropertyResponse> searchProperties(
            Long userId, RealEstateSearchCriteria criteria, Pageable pageable) {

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

        // name, currentValue, purchasePrice and rentalIncome are encrypted at rest.
        // DB-level LIKE / ORDER BY on these fields does not work against plaintext
        // input.
        // When either a keyword filter or a sort on an encrypted field is requested,
        // we fall back to an in-memory approach: fetch all matching rows (non-encrypted
        // filters applied at DB level), decrypt, then filter/sort/paginate in Java.
        Set<String> encryptedSortFields =
                Set.of("name", "currentValue", "purchasePrice", "rentalIncome");
        boolean hasSortOnEncryptedField =
                pageable.getSort().stream()
                        .anyMatch(order -> encryptedSortFields.contains(order.getProperty()));

        boolean hasValueFilter =
                criteria.getValueMin() != null
                        || criteria.getValueMax() != null
                        || criteria.getValueExact() != null
                        || criteria.getPriceMin() != null
                        || criteria.getPriceMax() != null
                        || criteria.getRentalIncomeMin() != null;
        if (hasKeyword || hasSortOnEncryptedField || hasValueFilter) {
            // Build criteria without keyword so other non-encrypted filters still apply at
            // DB level
            RealEstateSearchCriteria criteriaWithoutKeyword =
                    RealEstateSearchCriteria.builder()
                            .propertyType(criteria.getPropertyType())
                            .currency(criteria.getCurrency())
                            .isActive(criteria.getIsActive())
                            .hasMortgage(criteria.getHasMortgage())
                            .purchaseDateFrom(criteria.getPurchaseDateFrom())
                            .purchaseDateTo(criteria.getPurchaseDateTo())
                            .build();

            Specification<RealEstateProperty> specWithoutKeyword =
                    RealEstateSpecification.buildSpecification(userId, criteriaWithoutKeyword);
            List<RealEstateProperty> allMatching = realEstateRepository.findAll(specWithoutKeyword);

            // Decrypt and apply keyword filter in memory
            final String keyword = hasKeyword ? criteria.getKeyword() : null;
            final boolean keywordRegex = criteria.isKeywordRegex();
            List<RealEstatePropertyResponse> filtered =
                    allMatching.stream()
                            .map(property -> toResponseWithDecryption(property))
                            .filter(
                                    response ->
                                            keyword == null
                                                    || org.openfinance.util.RegexSearchUtil
                                                            .matchesAny(
                                                                    keyword,
                                                                    keywordRegex,
                                                                    response.getName(),
                                                                    response.getAddress(),
                                                                    response.getNotes()))
                            .filter(response -> matchesPropertyAmounts(response, criteria))
                            .collect(Collectors.toList());

            if (pageable.isUnpaged()) return new PageImpl<>(filtered);

            // Apply in-memory sort (handles encrypted sort fields correctly)
            Sort sort = pageable.getSort();
            if (sort.isSorted()) {
                Comparator<RealEstatePropertyResponse> comparator = null;
                for (Sort.Order order : sort) {
                    Comparator<RealEstatePropertyResponse> fieldComp =
                            buildPropertyComparator(order, criteria.getAmountCurrencyMode());
                    if (fieldComp != null) {
                        comparator =
                                comparator == null
                                        ? fieldComp
                                        : comparator.thenComparing(fieldComp);
                    }
                }
                if (comparator != null) {
                    filtered.sort(comparator.thenComparing(RealEstatePropertyResponse::getId));
                }
            }

            // Paginate manually
            int pageSize = pageable.getPageSize();
            int pageNumber = pageable.getPageNumber();
            int fromIndex = Math.min(pageNumber * pageSize, filtered.size());
            int toIndex = Math.min(fromIndex + pageSize, filtered.size());

            log.debug(
                    "In-memory search found {} properties after filter (page {}/{})",
                    filtered.size(),
                    pageNumber + 1,
                    (filtered.size() + pageSize - 1) / pageSize);

            return new PageImpl<>(filtered.subList(fromIndex, toIndex), pageable, filtered.size());
        }

        // Standard DB-level query (no keyword filter, sort field not encrypted)
        Specification<RealEstateProperty> spec =
                RealEstateSpecification.buildSpecification(userId, criteria);
        Page<RealEstateProperty> propertyPage = realEstateRepository.findAll(spec, pageable);

        log.debug(
                "Found {} properties (page {}/{})",
                propertyPage.getNumberOfElements(),
                propertyPage.getNumber() + 1,
                propertyPage.getTotalPages());

        return propertyPage.map(property -> toResponseWithDecryption(property));
    }

    @Transactional(readOnly = true)
    public PortfolioTotals.Properties totals(Long userId, RealEstateSearchCriteria criteria) {
        return PortfolioTotalsCalculator.properties(
                searchProperties(userId, criteria, Pageable.unpaged()).getContent(),
                defaultCurrencyProvider.resolveForUser(userId));
    }

    /**
     * Applies numeric filters after entity decryption. SQL comparisons cannot be used against
     * encrypted amounts, so these bounds must be checked before pagination.
     */
    private boolean matchesPropertyAmounts(
            RealEstatePropertyResponse property, RealEstateSearchCriteria criteria) {
        AmountCurrencyMode mode = criteria.getAmountCurrencyMode();
        return AmountComparison.matches(
                        propertyAmount(property, "currentValue", mode),
                        criteria.getValueMin(),
                        criteria.getValueMax(),
                        criteria.getValueExact())
                && AmountComparison.matches(
                        propertyAmount(property, "purchasePrice", mode),
                        criteria.getPriceMin(),
                        criteria.getPriceMax(),
                        null)
                && AmountComparison.matches(
                        propertyAmount(property, "rentalIncome", mode),
                        criteria.getRentalIncomeMin(),
                        null,
                        null);
    }

    private BigDecimal propertyAmount(
            RealEstatePropertyResponse property, String field, AmountCurrencyMode mode) {
        if (field.equals("currentValue")) {
            return AmountComparison.select(
                    property.getCurrentValue(),
                    property.getCurrency(),
                    property.getValueInBaseCurrency(),
                    property.getBaseCurrency(),
                    property.getIsConverted(),
                    mode);
        }
        BigDecimal nativeAmount =
                field.equals("purchasePrice")
                        ? property.getPurchasePrice()
                        : property.getRentalIncome();
        return AmountComparison.atRate(
                nativeAmount,
                property.getCurrency(),
                property.getBaseCurrency(),
                property.getExchangeRate(),
                property.getIsConverted(),
                mode);
    }

    private Comparator<RealEstatePropertyResponse> buildPropertyComparator(
            Sort.Order order, AmountCurrencyMode mode) {
        String field = order.getProperty();
        if (Set.of("currentValue", "purchasePrice", "rentalIncome").contains(field)) {
            return AmountComparison.comparator(
                    property -> propertyAmount(property, field, mode), order.isAscending());
        }
        Comparator<RealEstatePropertyResponse> comparator =
                switch (field) {
                    case "name" -> Comparator.comparing(
                            property -> property.getName() == null ? "" : property.getName(),
                            String.CASE_INSENSITIVE_ORDER);
                    case "purchaseDate" -> Comparator.comparing(
                            RealEstatePropertyResponse::getPurchaseDate,
                            Comparator.nullsLast(Comparator.naturalOrder()));
                    case "createdAt" -> Comparator.comparing(
                            RealEstatePropertyResponse::getCreatedAt,
                            Comparator.nullsLast(Comparator.naturalOrder()));
                    case "id" -> Comparator.comparing(RealEstatePropertyResponse::getId);
                    default -> null;
                };
        return comparator != null && order.isDescending() ? comparator.reversed() : comparator;
    }

    /**
     * Calculates equity for a property (current value - mortgage balance).
     *
     * <p>Equity represents the portion of the property owned outright. If no mortgage is linked,
     * equity equals the current property value.
     *
     * <p>Requirement REQ-2.16.2: Calculate property equity
     *
     * @param propertyId the ID of the property
     * @param userId the ID of the user (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return detailed equity breakdown including LTV ratio
     * @throws RealEstatePropertyNotFoundException if property not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public PropertyEquityResponse calculateEquity(Long propertyId, Long userId) {
        if (propertyId == null) {
            throw new IllegalArgumentException("Property ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Calculating equity for property {}: userId={}", propertyId, userId);

        // Fetch property with mortgage
        RealEstateProperty property =
                realEstateRepository
                        .findByIdAndUserIdWithMortgage(propertyId, userId)
                        .orElseThrow(
                                () ->
                                        RealEstatePropertyNotFoundException.byIdAndUser(
                                                propertyId, userId));

        // Get current value (decrypted by JPA converter)
        BigDecimal currentValue = new BigDecimal(property.getCurrentValue());

        // Get mortgage balance if linked
        BigDecimal mortgageBalance = BigDecimal.ZERO;
        Long mortgageId = null;
        boolean hasMortgage = false;

        // Explicitly load mortgage if relationship is null but mortgageId is present
        Liability mortgage = property.getMortgage();
        if (mortgage == null && property.getMortgageId() != null) {
            mortgage = liabilityRepository.findById(property.getMortgageId()).orElse(null);
        }

        if (mortgage != null) {
            mortgageBalance = mortgageBalanceInPropertyCurrency(mortgage, property.getCurrency());
            mortgageId = mortgage.getId();
            hasMortgage = true;
        }

        mortgageBalance =
                assetFinancingService.propertyDebt(
                        userId,
                        property.getAssetId(),
                        property.getMortgageId(),
                        property.getCurrency());
        // Includes allocated financing even when the lender holds no mortgage.
        BigDecimal equity = currentValue.subtract(mortgageBalance);

        // Calculate percentages
        BigDecimal equityPercentage = null;
        BigDecimal loanToValueRatio = null;

        if (currentValue.compareTo(BigDecimal.ZERO) > 0) {
            equityPercentage =
                    equity.divide(currentValue, SCALE, RoundingMode.HALF_UP)
                            .multiply(MathConstants.HUNDRED)
                            .setScale(2, RoundingMode.HALF_UP);

            {
                loanToValueRatio =
                        mortgageBalance
                                .divide(currentValue, SCALE, RoundingMode.HALF_UP)
                                .multiply(MathConstants.HUNDRED)
                                .setScale(2, RoundingMode.HALF_UP);
            }
        }

        String propertyName = property.getName();

        return PropertyEquityResponse.builder()
                .propertyId(propertyId)
                .propertyName(propertyName)
                .currentValue(currentValue)
                .mortgageBalance(mortgageBalance)
                .equity(equity)
                .equityPercentage(equityPercentage)
                .loanToValueRatio(loanToValueRatio)
                .currency(property.getCurrency())
                .mortgageId(mortgageId)
                .hasMortgage(hasMortgage)
                .build();
    }

    /**
     * Calculates Return on Investment (ROI) for a property.
     *
     * <p>ROI considers both capital appreciation and rental income over the holding period.
     * Formula: ((currentValue - purchasePrice + totalRentalIncome) / purchasePrice) * 100
     *
     * <p>Requirement REQ-2.16.2: Calculate property ROI
     *
     * @param propertyId the ID of the property
     * @param userId the ID of the user (for authorization)
     * @param encryptionKey the AES-256 encryption key for decrypting sensitive fields
     * @return detailed ROI breakdown including appreciation and rental income
     * @throws RealEstatePropertyNotFoundException if property not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null
     */
    @Transactional(readOnly = true)
    public PropertyROIResponse calculateROI(Long propertyId, Long userId) {
        if (propertyId == null) {
            throw new IllegalArgumentException("Property ID cannot be null");
        }
        if (userId == null) {
            throw new IllegalArgumentException("User ID cannot be null");
        }
        log.debug("Calculating ROI for property {}: userId={}", propertyId, userId);

        // Fetch property
        RealEstateProperty property =
                realEstateRepository
                        .findByIdAndUserId(propertyId, userId)
                        .orElseThrow(
                                () ->
                                        RealEstatePropertyNotFoundException.byIdAndUser(
                                                propertyId, userId));

        // Get fields (decrypted by JPA converter)
        String propertyName = property.getName();
        BigDecimal purchasePrice = new BigDecimal(property.getPurchasePrice());
        BigDecimal currentValue = new BigDecimal(property.getCurrentValue());

        BigDecimal costBasis = purchasePrice.add(capitalizedCost(property));
        // Capitalized expenditure is an investment contribution, not appreciation.
        BigDecimal performanceBasis =
                property.getAcquisitionValue() == null
                        ? null
                        : property.getAcquisitionValue().add(costBasis.subtract(purchasePrice));
        BigDecimal appreciation =
                performanceBasis == null ? null : currentValue.subtract(performanceBasis);
        BigDecimal appreciationPercentage = null;

        if (performanceBasis != null && performanceBasis.signum() > 0) {
            appreciationPercentage =
                    appreciation
                            .divide(performanceBasis, SCALE, RoundingMode.HALF_UP)
                            .multiply(MathConstants.HUNDRED)
                            .setScale(2, RoundingMode.HALF_UP);
        }

        // Calculate holding period
        long yearsOwned = 0;
        if (property.getPurchaseDate() != null) {
            yearsOwned =
                    Math.max(
                            0,
                            ChronoUnit.YEARS.between(
                                    property.getPurchaseDate(), ReportingClock.today()));
        }

        long monthsOwned = 0;
        if (property.getPurchaseDate() != null) {
            monthsOwned =
                    Math.max(
                            0,
                            ChronoUnit.MONTHS.between(
                                    property.getPurchaseDate(), ReportingClock.today()));
        }

        // Handle rental income
        BigDecimal monthlyRentalIncome = null;
        BigDecimal totalRentalIncome = null;
        BigDecimal rentalYield = null;
        boolean isRentalProperty = false;

        if (property.getRentalIncome() != null) {
            monthlyRentalIncome = new BigDecimal(property.getRentalIncome());
            totalRentalIncome = monthlyRentalIncome.multiply(new BigDecimal(monthsOwned));
            isRentalProperty = monthlyRentalIncome.compareTo(BigDecimal.ZERO) > 0;

            // Calculate annual rental yield
            if (currentValue.compareTo(BigDecimal.ZERO) > 0) {
                BigDecimal annualRentalIncome =
                        monthlyRentalIncome.multiply(new BigDecimal(MONTHS_PER_YEAR));
                rentalYield =
                        annualRentalIncome
                                .divide(currentValue, SCALE, RoundingMode.HALF_UP)
                                .multiply(MathConstants.HUNDRED)
                                .setScale(2, RoundingMode.HALF_UP);
            }
        }

        // Calculate total ROI
        BigDecimal totalROI = null;
        BigDecimal annualizedReturn = null;

        if (performanceBasis != null && performanceBasis.signum() > 0) {
            BigDecimal totalGain = appreciation;
            if (totalRentalIncome != null) {
                totalGain = totalGain.add(totalRentalIncome);
            }

            totalROI =
                    totalGain
                            .divide(performanceBasis, SCALE, RoundingMode.HALF_UP)
                            .multiply(MathConstants.HUNDRED)
                            .setScale(2, RoundingMode.HALF_UP);

            annualizedReturn =
                    org.openfinance.util.AnnualizedReturns.compound(
                            performanceBasis,
                            performanceBasis.add(totalGain),
                            property.getPurchaseDate(),
                            ReportingClock.today());
        }

        return PropertyROIResponse.builder()
                .propertyId(propertyId)
                .propertyName(propertyName)
                .purchasePrice(purchasePrice)
                .costBasis(costBasis)
                .receivedValue(property.getReceivedValue())
                .performanceBasis(performanceBasis)
                .currentValue(currentValue)
                .purchaseDate(property.getPurchaseDate())
                .yearsOwned(yearsOwned)
                .appreciation(appreciation)
                .appreciationPercentage(appreciationPercentage)
                .monthlyRentalIncome(monthlyRentalIncome)
                .totalRentalIncome(totalRentalIncome)
                .rentalYield(rentalYield)
                .totalROI(totalROI)
                .annualizedReturn(annualizedReturn)
                .currency(property.getCurrency())
                .isRentalProperty(isRentalProperty)
                .build();
    }

    /**
     * Updates the estimated current value of a property.
     *
     * <p>This method allows updating the property's current market value based on new appraisals,
     * market data, or automated valuation models.
     *
     * <p>Requirement REQ-2.16.1: Update property value estimates
     *
     * <p>Requirement REQ-3.2: Authorization check - verify property ownership
     *
     * @param propertyId the ID of the property
     * @param userId the ID of the user (for authorization)
     * @param newValue the new estimated value
     * @param encryptionKey the AES-256 encryption key for encrypting the new value
     * @return the updated property response with recalculated fields
     * @throws RealEstatePropertyNotFoundException if property not found or doesn't belong to user
     * @throws IllegalArgumentException if any parameter is null or newValue is negative
     */
    @CacheEvict(
            value = {
                "dashboardSummary",
                "netWorthSummary",
                "accountSummaries",
                "assetAllocation",
                "portfolioPerformance",
                "networthAllocation"
            },
            allEntries = true)
    @ReversibleOperation(
            entity = EntityType.REAL_ESTATE,
            operation = OperationType.UPDATE,
            userArgument = 1,
            idArgument = 0)
    public RealEstatePropertyResponse estimateValue(
            Long propertyId, Long userId, BigDecimal newValue) {
        if (propertyId == null || userId == null) {
            throw new IllegalArgumentException("Property and owner are required");
        }
        if (newValue == null || newValue.signum() < 0) {
            throw new IllegalArgumentException("New value must be non-negative");
        }
        RealEstateProperty property =
                realEstateRepository
                        .findByIdAndUserId(propertyId, userId)
                        .orElseThrow(
                                () ->
                                        RealEstatePropertyNotFoundException.byIdAndUser(
                                                propertyId, userId));
        if (property.getSoldDate() != null)
            throw InvalidTransactionException.assetValuation(
                    "propertyOwned", "Valuations require an owned property");
        if (property.getAcquisitionType() == AcquisitionType.PLANNED && newValue.signum() != 0) {
            throw new InvalidTransactionException(
                    "Complete acquisition before valuing a planned property");
        }
        if (property.getAcquisitionType() != AcquisitionType.PLANNED)
            preserveLegacyValuation(property);
        RealEstatePropertyResponse before = toResponseWithDecryption(property);
        property.setCurrentValue(newValue.toPlainString());
        RealEstateProperty saved = realEstateRepository.save(property);
        if (saved.getAssetId() != null) {
            AssetRequest update = new AssetRequest();
            update.setCurrentPrice(newValue);
            assetService.updatePropertyAsset(saved.getAssetId(), userId, update);
        }
        if (saved.getAcquisitionType() != AcquisitionType.PLANNED)
            recordValueHistory(saved, newValue);
        invalidateSnapshotsFrom(userId, ReportingClock.today());
        RealEstatePropertyResponse response = toResponseWithDecryption(saved);
        operationHistoryService.record(
                userId,
                EntityType.REAL_ESTATE,
                propertyId,
                response.getName(),
                OperationType.UPDATE,
                before,
                null);
        return response;
    }

    /**
     * Applies the explicitly chosen valuation increase for an improvement. The expense and cost
     * basis are recorded independently. Records a value history entry and invalidates snapshots
     * from the movement date onward.
     *
     * <p>Currency guard (Task 6/9): {@code movementCurrency} — the currency the user actually
     * moved, i.e. {@code originalCurrency} when a conversion was applied, else the transaction
     * currency — must match the property's currency, mirroring the liability guard. The caller
     * passes the amount already expressed in the property's currency.
     *
     * @param propertyId the ID of the property being improved
     * @param userId the owner's ID
     * @param amount the chosen valuation increase in the property's currency
     * @param movementDate the movement date (history effective date, snapshot invalidation start)
     * @param movementCurrency the currency the movement is expressed in (must match the property's)
     */
    public void applyCapitalImprovement(
            Long propertyId,
            Long userId,
            BigDecimal amount,
            LocalDate movementDate,
            String movementCurrency) {
        applyCapitalImprovement(
                propertyId,
                userId,
                amount,
                movementDate,
                movementCurrency,
                java.time.LocalDateTime.now());
    }

    public void applyCapitalImprovement(
            Long propertyId,
            Long userId,
            BigDecimal amount,
            LocalDate movementDate,
            String movementCurrency,
            java.time.LocalDateTime recordedAt) {
        applyCapitalImprovement(
                propertyId, userId, amount, movementDate, movementCurrency, recordedAt, null);
    }

    /** A direct lender payment adds cost without fabricating a bank-account transaction. */
    public void capitalizeDirectDraw(Long userId, LiabilityTranche tranche, boolean increaseValue) {
        if (!userId.equals(tranche.getUserId())
                || !tranche.isDirectDisbursement()
                || tranche.getRealEstateId() == null
                || tranche.getStatus() != TrancheStatus.DRAWN
                || tranche.getCapitalizedAmount() != null) {
            throw InvalidTransactionException.invalidPropertyCapitalization();
        }
        tranche.setCapitalizedAmount(tranche.getDrawnAmount());
        tranche.setValuationChange(increaseValue ? tranche.getDrawnAmount() : BigDecimal.ZERO);
        liabilityTrancheRepository.save(tranche);
        applyCapitalImprovement(
                tranche.getRealEstateId(),
                userId,
                tranche.getValuationChange(),
                tranche.getDrawnDate(),
                tranche.getCurrency(),
                java.time.LocalDateTime.now(),
                tranche.getId());
    }

    private void applyCapitalImprovement(
            Long propertyId,
            Long userId,
            BigDecimal amount,
            LocalDate movementDate,
            String movementCurrency,
            java.time.LocalDateTime recordedAt,
            Long sourceTrancheId) {
        RealEstateProperty property =
                realEstateRepository
                        .findByIdAndUserId(propertyId, userId)
                        .orElseThrow(
                                () ->
                                        RealEstatePropertyNotFoundException.byIdAndUser(
                                                propertyId, userId));
        if (property.getAcquisitionType() == org.openfinance.entity.AcquisitionType.PLANNED) {
            throw new InvalidTransactionException(
                    "Complete the property's acquisition before capitalizing improvements");
        }
        if (property.getPurchaseDate() != null
                && movementDate.isBefore(property.getPurchaseDate())) {
            throw new InvalidTransactionException("An improvement cannot precede acquisition");
        }
        if (movementCurrency != null
                && property.getCurrency() != null
                && !property.getCurrency().equalsIgnoreCase(movementCurrency)) {
            throw InvalidTransactionException.improvementCurrencyMismatch(
                    movementCurrency, property.getCurrency(), propertyId, "property");
        }
        if (amount.signum() == 0) return;
        preserveLegacyValuation(property);
        recordValueHistory(property, amount, movementDate, true, recordedAt, sourceTrancheId);
        synchronizeValuation(property, userId);
        invalidateSnapshotsFrom(userId, movementDate);
    }

    /**
     * Reverses a previously applied capitalized improvement on a property: decreases the current
     * value by the improvement amount (floored at zero), records a value history entry and
     * invalidates net worth snapshots from the movement date onward.
     *
     * @param propertyId the ID of the property
     * @param userId the owner's ID
     * @param amount the original improvement amount
     * @param movementDate the original movement date (history effective date, snapshot invalidation
     *     start)
     */
    public void reverseCapitalImprovement(
            Long propertyId, Long userId, BigDecimal amount, LocalDate movementDate) {
        reverseCapitalImprovement(
                propertyId, userId, amount, movementDate, java.time.LocalDateTime.now());
    }

    public void reverseCapitalImprovement(
            Long propertyId,
            Long userId,
            BigDecimal amount,
            LocalDate movementDate,
            java.time.LocalDateTime recordedAt) {
        if (amount.signum() == 0) return;
        RealEstateProperty property =
                realEstateRepository
                        .findByIdAndUserId(propertyId, userId)
                        .orElseThrow(
                                () ->
                                        RealEstatePropertyNotFoundException.byIdAndUser(
                                                propertyId, userId));
        recordValueAdjustment(property, amount.negate(), movementDate, recordedAt);
        synchronizeValuation(property, userId);
        invalidateSnapshotsFrom(userId, movementDate);
    }

    private BigDecimal capitalizedCost(RealEstateProperty property) {
        return org.openfinance.util.CapitalizedCosts.total(
                        transactionRepository.findByRealEstateIdAndUserId(
                                property.getId(), property.getUserId()))
                .add(
                        org.openfinance.util.CapitalizedCosts.directFunding(
                                liabilityTrancheRepository.findByRealEstateIdAndUserId(
                                        property.getId(), property.getUserId())));
    }

    private List<RealEstateValueHistory> preserveLegacyValuation(RealEstateProperty property) {
        List<RealEstateValueHistory> rows =
                valueHistoryRepository.findByPropertyIdAndUserIdOrderByEffectiveDateAsc(
                        property.getId(), property.getUserId());
        RealEstateValueHistory legacy = PropertyValuationHistory.unrecorded(property, rows);
        if (legacy == null) return rows;
        valueHistoryRepository.save(legacy);
        return List.of(legacy);
    }

    private void prepareValuationsForEdit(
            RealEstateProperty property, RealEstatePropertyRequest request) {
        List<RealEstateValueHistory> rows = preserveLegacyValuation(property);
        if (request.getPurchaseDate() != null
                && rows.stream()
                        .anyMatch(
                                row ->
                                        !row.isAdjustment()
                                                && row.getEffectiveDate()
                                                        .isBefore(request.getPurchaseDate())))
            throw InvalidTransactionException.assetValuation(
                    "propertyDate", "Acquisition cannot follow a valuation");
    }

    private BigDecimal currentValuation(RealEstateProperty property) {
        LocalDate today = ReportingClock.today();
        List<RealEstateValueHistory> rows =
                valueHistoryRepository.findHistoryUpToDate(property.getId(), today);
        RealEstateValueHistory active = PropertyValuationHistory.latest(rows, today);
        if (active != null
                && active.index() != null
                && !active.index().code().equals(FrenchPropertyMarket.series(property))) {
            throw InvalidTransactionException.assetValuation(
                    "propertyMarket", "The automatic valuation does not match the property market");
        }
        validateAutomaticReferences(property, rows);
        PropertyValuationHistory.Valuation valuation =
                PropertyValuationHistory.atDate(property, rows, today);
        return valuation.currency().equalsIgnoreCase(property.getCurrency())
                ? valuation.amount()
                : exchangeRateService.convert(
                        valuation.amount(), valuation.currency(), property.getCurrency());
    }

    /** A later manual valuation can hide a broken earlier period from today's total. */
    private void validateAutomaticReferences(
            RealEstateProperty property, List<RealEstateValueHistory> rows) {
        for (RealEstateValueHistory row : rows) {
            if (row.getMarketIndex() == null) continue;
            LocalDate start = row.getEffectiveDate();
            if (PropertyValuationHistory.latest(rows, start) != row) continue;
            if (PropertyValuationHistory.atDate(property, rows, start).estimate() == null) {
                throw InvalidTransactionException.assetValuation(
                        "propertyReference",
                        "An automatic estimate requires a covered starting value");
            }
        }
    }

    /** Keep the property's acquisition basis and mirror in sync without overwriting appraisals. */
    void synchronizeAcquisitionCost(
            RealEstateProperty property, Asset mirror, BigDecimal costChange) {
        preserveLegacyValuation(property);
        BigDecimal cost =
                MoneyPrecision.calculated(property.getPurchasePriceDecimal().add(costChange));
        if (cost.signum() < 0)
            throw InvalidTransactionException.investment(
                    "propertyConversion.managed",
                    "Check the converted property's acquisition cost");
        property.setPurchasePrice(cost.toPlainString());
        mirror.setPurchasePrice(cost);
        BigDecimal current = currentValuation(property);
        property.setCurrentValue(current.toPlainString());
        mirror.setCurrentPrice(current);
        mirror.setValuationRemainder(BigDecimal.ZERO);
        realEstateRepository.save(property);
    }

    void synchronizeValuation(RealEstateProperty property, Long userId) {
        BigDecimal updated = currentValuation(property);
        property.setCurrentValue(updated.toPlainString());
        realEstateRepository.save(property);
        if (property.getAssetId() != null) {
            AssetRequest update = new AssetRequest();
            update.setCurrentPrice(updated);
            assetService.updatePropertyAsset(property.getAssetId(), userId, update);
        }
    }

    // ========== Private Helper Methods ==========

    /**
     * Inserts a row into {@code real_estate_value_history} recording the property's value as of
     * today.
     */
    private void recordValueHistory(RealEstateProperty property, BigDecimal plainValue) {
        recordValueHistory(property, plainValue, ReportingClock.today());
    }

    /**
     * Inserts a row into {@code real_estate_value_history} recording the property's value as of
     * {@code effectiveDate} (today when null).
     */
    private void recordValueHistory(
            RealEstateProperty property, BigDecimal plainValue, LocalDate effectiveDate) {
        recordValueHistory(property, plainValue, effectiveDate, false);
    }

    private void recordValueAdjustment(
            RealEstateProperty property,
            BigDecimal amount,
            LocalDate date,
            java.time.LocalDateTime recordedAt) {
        recordValueHistory(property, amount, date, true, recordedAt);
    }

    private void recordValueHistory(
            RealEstateProperty property,
            BigDecimal plainValue,
            LocalDate effectiveDate,
            boolean adjustment) {
        recordValueHistory(property, plainValue, effectiveDate, adjustment, null);
    }

    private void recordValueHistory(
            RealEstateProperty property,
            BigDecimal plainValue,
            LocalDate effectiveDate,
            boolean adjustment,
            java.time.LocalDateTime recordedAt) {
        recordValueHistory(property, plainValue, effectiveDate, adjustment, recordedAt, null);
    }

    private void recordValueHistory(
            RealEstateProperty property,
            BigDecimal plainValue,
            LocalDate effectiveDate,
            boolean adjustment,
            java.time.LocalDateTime recordedAt,
            Long sourceTrancheId) {
        RealEstateValueHistory entry =
                RealEstateValueHistory.builder()
                        .propertyId(property.getId())
                        .userId(property.getUserId())
                        .effectiveDate(
                                effectiveDate != null ? effectiveDate : ReportingClock.today())
                        .recordedValue(plainValue.toString())
                        .adjustment(adjustment)
                        .movementRecordedAt(recordedAt)
                        .sourceTrancheId(sourceTrancheId)
                        .currency(property.getCurrency())
                        .currencyId(property.getCurrencyId())
                        .build();
        valueHistoryRepository.save(entry);
        log.debug("Recorded value history for property {}", property.getId());
    }

    /**
     * Validates that a mortgage (liability) exists and belongs to the specified user.
     *
     * @param mortgageId the liability ID to validate
     * @param userId the user ID to check ownership
     * @throws LiabilityNotFoundException if mortgage not found or doesn't belong to user
     */
    private void validateMortgageOwnership(Long mortgageId, Long userId) {
        if (!liabilityRepository.existsByIdAndUserId(mortgageId, userId)) {
            throw LiabilityNotFoundException.byIdAndUser(mortgageId, userId);
        }
    }

    /**
     * Encrypts all sensitive fields of a property entity.
     *
     * @param property the entity to encrypt (modified in place)
     * @param request the source request with plaintext values
     * @param encryptionKey the encryption key
     */
    private void encryptProperty(RealEstateProperty property, RealEstatePropertyRequest request) {
        property.setName(request.getName());
        property.setAddress(request.getAddress());
        property.setPurchasePrice(request.getPurchasePrice().toString());
        property.setReceivedValue(request.getReceivedValue());
        if (request.getCurrentValue() != null) {
            property.setCurrentValue(request.getCurrentValue().toPlainString());
        } else if (property.getId() == null
                || property.getAcquisitionType() == AcquisitionType.PLANNED) {
            property.setCurrentValue(
                    PropertyValuationHistory.openingValue(property).toPlainString());
        } else if (property.getSoldDate() == null) {
            property.setCurrentValue(currentValuation(property).toPlainString());
        }

        if (request.getRentalIncome() != null) {
            property.setRentalIncome(request.getRentalIncome().toString());
        }

        if (request.getNotes() != null && !request.getNotes().isBlank()) {
            property.setNotes(request.getNotes());
        }

        if (request.getDocuments() != null && !request.getDocuments().isBlank()) {
            property.setDocuments(request.getDocuments());
        }
    }

    /** Helper to create a linked Asset for a Real Estate property. */
    private void createLinkedAsset(
            Long userId, RealEstateProperty property, RealEstatePropertyRequest request) {
        AssetRequest assetRequest = new AssetRequest();
        assetRequest.setName(request.getName());
        assetRequest.setType(AssetType.REAL_ESTATE);
        assetRequest.setQuantity(BigDecimal.ONE);
        assetRequest.setPurchasePrice(request.getPurchasePrice());
        assetRequest.setCurrentPrice(property.getCurrentValueDecimal());
        assetRequest.setCurrency(request.getCurrency());
        assetRequest.setPurchaseDate(request.getPurchaseDate());
        assetRequest.setCurrency(property.getCurrency());
        assetRequest.setAcquisitionType(property.getAcquisitionType());
        assetRequest.setReceivedValue(property.getReceivedValue());
        assetRequest.setNotes("Linked to Real Estate Property: " + request.getAddress());

        // Physical asset fields
        assetRequest.setCondition(
                AssetType.REAL_ESTATE.isPhysical()
                        ? org.openfinance.entity.AssetCondition.GOOD
                        : null); // Default
        // or
        // map
        // if
        // needed

        AssetResponse createdAsset = assetService.createPropertyAsset(userId, assetRequest);
        property.setAssetId(createdAsset.getId());
    }

    /** Helper to update the linked Asset. */
    private void updateLinkedAsset(
            Long userId, RealEstateProperty property, RealEstatePropertyRequest request) {
        // We need to fetch the current asset to reuse fields we don't want to change or
        // that are required
        // But for now, let's map what we have.
        AssetRequest assetRequest = new AssetRequest();
        assetRequest.setName(request.getName());
        assetRequest.setCurrentPrice(property.getCurrentValueDecimal());
        assetRequest.setPurchasePrice(request.getPurchasePrice()); // In case it was corrected
        assetRequest.setPurchaseDate(request.getPurchaseDate());
        assetRequest.setCurrency(property.getCurrency());
        assetRequest.setAcquisitionType(property.getAcquisitionType());
        assetRequest.setReceivedValue(property.getReceivedValue());

        // We don't want to overwrite other fields if they are null in the request?
        // RealEstatePropertyRequest usually has all fields for update.

        assetService.updatePropertyAsset(property.getAssetId(), userId, assetRequest);
    }

    /**
     * Converts a RealEstateProperty entity to a RealEstatePropertyResponse DTO with decryption and
     * calculated fields.
     *
     * @param property the entity to convert
     * @param encryptionKey the decryption key
     * @return the response DTO with decrypted data and calculated fields
     */
    private BigDecimal mortgageNativeBalance(Liability mortgage) {
        return mortgage.getRepresentedByAccountId() == null
                ? new BigDecimal(mortgage.getCurrentBalance())
                : assetFinancingService.outstandingBalance(mortgage.getUserId(), mortgage.getId());
    }

    private BigDecimal mortgageBalanceInPropertyCurrency(Liability mortgage, String currency) {
        BigDecimal balance = mortgageNativeBalance(mortgage);
        return mortgage.getCurrency().equalsIgnoreCase(currency)
                ? balance
                : exchangeRateService.convert(balance, mortgage.getCurrency(), currency);
    }

    RealEstatePropertyResponse toResponseWithDecryption(RealEstateProperty property) {
        // Map basic fields using MapStruct
        RealEstatePropertyResponse response = realEstateMapper.toResponse(property);
        response.setConvertedFromHolding(
                property.getAsset() != null && property.getAsset().getImportSource() != null);

        // Manually set isActive (MapStruct has issues with boolean "is" prefix fields)
        response.setActive(property.isActive() && property.getSoldDate() == null);
        response.setOwnershipStatus(
                property.getSoldDate() != null
                        ? "CLOSED"
                        : !property.isActive()
                                ? "ARCHIVED"
                                : property.getAcquisitionType()
                                                == org.openfinance.entity.AcquisitionType.PLANNED
                                        ? "PLANNED"
                                        : "OWNED");

        // Get fields (decrypted by JPA converter)
        response.setName(property.getName());
        response.setAddress(property.getAddress());

        BigDecimal purchasePrice = new BigDecimal(property.getPurchasePrice());
        response.setPurchasePrice(purchasePrice);

        BigDecimal currentValue = new BigDecimal(property.getCurrentValue());
        response.setCurrentValue(currentValue);

        if (property.getRentalIncome() != null) {
            BigDecimal rentalIncome = new BigDecimal(property.getRentalIncome());
            response.setRentalIncome(rentalIncome);
        }

        if (property.getNotes() != null) {
            response.setNotes(property.getNotes());
        }

        if (property.getDocuments() != null) {
            response.setDocuments(property.getDocuments());
        }

        // Capital improvements add invested cost without creating market appreciation.
        BigDecimal costBasis = purchasePrice.add(capitalizedCost(property));
        BigDecimal performanceBasis =
                property.getAcquisitionValue() == null
                        ? null
                        : property.getAcquisitionValue().add(costBasis.subtract(purchasePrice));
        BigDecimal appreciation =
                performanceBasis == null ? null : currentValue.subtract(performanceBasis);
        response.setAppreciation(appreciation);
        response.setPerformanceBasis(performanceBasis);
        if (property.getSaleTransactionId() != null) {
            transactionRepository
                    .findByIdAndUserId(property.getSaleTransactionId(), property.getUserId())
                    .ifPresent(
                            sale -> {
                                response.setSaleProceeds(sale.getAmount());
                                response.setRealizedGain(
                                        performanceBasis == null
                                                ? null
                                                : sale.getAmount().subtract(performanceBasis));
                            });
        }
        response.setAppreciationPercentage(null);
        response.setRoi(null);

        if (performanceBasis != null && performanceBasis.signum() > 0) {
            BigDecimal appreciationPercentage =
                    appreciation
                            .divide(performanceBasis, SCALE, RoundingMode.HALF_UP)
                            .multiply(MathConstants.HUNDRED)
                            .setScale(2, RoundingMode.HALF_UP);
            response.setAppreciationPercentage(appreciationPercentage);
        }

        if (response.getRentalIncome() != null && currentValue.compareTo(BigDecimal.ZERO) > 0) {
            BigDecimal annualRentalIncome =
                    response.getRentalIncome().multiply(new BigDecimal(MONTHS_PER_YEAR));
            BigDecimal rentalYield =
                    annualRentalIncome
                            .divide(currentValue, SCALE, RoundingMode.HALF_UP)
                            .multiply(MathConstants.HUNDRED)
                            .setScale(2, RoundingMode.HALF_UP);
            response.setRentalYield(rentalYield);
        }

        // Calculate years owned
        if (property.getPurchaseDate() != null) {
            long yearsOwned =
                    Math.max(
                            0,
                            ChronoUnit.YEARS.between(
                                    property.getPurchaseDate(), ReportingClock.today()));
            response.setYearsOwned(yearsOwned);
        }

        // Handle mortgage-related fields
        // Explicitly load mortgage if relationship is null but mortgageId is present
        Liability mortgage = property.getMortgage();
        if (mortgage == null && property.getMortgageId() != null) {
            mortgage = liabilityRepository.findById(property.getMortgageId()).orElse(null);
        }

        if (mortgage != null) {
            response.setMortgageName(mortgage.getName());

            BigDecimal mortgageBalance =
                    mortgageBalanceInPropertyCurrency(mortgage, property.getCurrency());
            response.setMortgageBalance(mortgageBalance);
            response.setMortgageOriginalBalance(mortgageNativeBalance(mortgage));
            response.setMortgageCurrency(mortgage.getCurrency());
            response.setMortgageExchangeRate(
                    mortgage.getCurrency().equalsIgnoreCase(property.getCurrency())
                            ? BigDecimal.ONE
                            : exchangeRateService.getExchangeRate(
                                    mortgage.getCurrency(), property.getCurrency(), null));

            // Calculate equity
            BigDecimal equity = currentValue.subtract(mortgageBalance);
            response.setEquity(equity);

            if (currentValue.compareTo(BigDecimal.ZERO) > 0) {
                BigDecimal equityPercentage =
                        equity.divide(currentValue, SCALE, RoundingMode.HALF_UP)
                                .multiply(MathConstants.HUNDRED)
                                .setScale(2, RoundingMode.HALF_UP);
                response.setEquityPercentage(equityPercentage);
            }
        } else {
            // No mortgage - equity equals current value
            response.setEquity(currentValue);
            response.setEquityPercentage(
                    currentValue.signum() > 0 ? new BigDecimal("100.00") : null);
        }

        BigDecimal allocatedDebt =
                assetFinancingService.propertyDebt(
                        property.getUserId(),
                        property.getAssetId(),
                        property.getMortgageId(),
                        property.getCurrency());
        response.setAllocatedDebt(allocatedDebt);
        response.setEquity(currentValue.subtract(allocatedDebt));
        response.setEquityPercentage(
                currentValue.signum() > 0
                        ? response.getEquity()
                                .divide(currentValue, SCALE, RoundingMode.HALF_UP)
                                .multiply(MathConstants.HUNDRED)
                        : null);

        // Calculate ROI (simplified - just appreciation for now, full calculation in
        // calculateROI method)
        if (performanceBasis != null && performanceBasis.signum() > 0) {
            BigDecimal roi =
                    appreciation
                            .divide(performanceBasis, SCALE, RoundingMode.HALF_UP)
                            .multiply(MathConstants.HUNDRED)
                            .setScale(2, RoundingMode.HALF_UP);
            response.setRoi(roi);
        }

        // Populate currency conversion metadata (Requirement REQ-3.4, REQ-3.5)
        populateConversionFields(
                response, property.getUserId(), property.getCurrency(), currentValue);

        return response;
    }

    /**
     * Populates currency conversion metadata fields on a RealEstatePropertyResponse.
     *
     * <p>Fetches the user's base currency from the database, then attempts to convert the
     * property's {@code currentValue} to the base currency using {@link ExchangeRateService}. On
     * failure, falls back to the native amount with {@code isConverted=false}.
     *
     * <p>Also performs secondary currency conversion when the user has a secondary currency
     * configured and it differs from the native currency.
     *
     * <p>Requirement REQ-3.4: RealEstateService populates conversion fields
     *
     * <p>Requirement REQ-3.5: Graceful fallback when conversion unavailable
     *
     * <p>Requirement REQ-4.4, REQ-4.5: Secondary conversion logic
     *
     * @param response the response DTO to populate
     * @param userId the property owner's user ID
     * @param nativeCurrency the property's native currency code (ISO 4217)
     * @param nativeValue the native current value
     */
    private void populateConversionFields(
            RealEstatePropertyResponse response,
            Long userId,
            String nativeCurrency,
            BigDecimal nativeValue) {
        CurrencyConversionHelper.ConversionResult r =
                currencyConversionHelper.convert(
                        userId, nativeCurrency, nativeValue, true, null, "property");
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

    private void recordOwnershipStatus(RealEstateProperty property, LocalDate date) {
        propertyStatusHistoryRepository.save(
                org.openfinance.entity.PropertyStatusHistory.builder()
                        .propertyId(property.getId())
                        .userId(property.getUserId())
                        .effectiveDate(date)
                        .active(property.isActive())
                        .build());
    }

    /** Invalidates derived chart snapshots after a property write. */
    private void invalidateSnapshotsFrom(Long userId, LocalDate fromDate) {
        if (fromDate != null) {
            netWorthRepository.deleteByUserIdAndSnapshotDateBetween(
                    userId, fromDate, ReportingClock.today());
        }
    }

    private Long resolveCurrencyId(String currencyCode) {
        if (currencyCode == null || currencyCode.isBlank()) return null;
        return currencyRepository
                .findByCode(currencyCode)
                .map(org.openfinance.entity.Currency::getId)
                .orElse(null);
    }

    private void indexPropertySearchTokens(
            RealEstateProperty property, String name, String address) {
        try {
            javax.crypto.SecretKey key = org.openfinance.security.EncryptionContext.getKey();
            if (key == null) {
                return;
            }
            javax.crypto.SecretKey searchKey = searchTokenService.deriveSearchKey(key);
            searchTokenService.indexEntity(
                    property.getUserId(),
                    "REAL_ESTATE",
                    property.getId(),
                    java.util.List.of(
                            new String[] {"name", name}, new String[] {"address", address}),
                    searchKey);
        } catch (Exception e) {
            log.warn(
                    "Failed to index property {} search tokens: {}",
                    property.getId(),
                    e.getMessage());
        }
    }
}
