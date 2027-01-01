package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import java.math.BigDecimal;
import java.time.Clock;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;
import org.mockito.InjectMocks;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.dto.PropertyEquityResponse;
import org.openfinance.dto.PropertyROIResponse;
import org.openfinance.dto.RealEstatePropertyRequest;
import org.openfinance.dto.RealEstatePropertyResponse;
import org.openfinance.entity.AcquisitionType;
import org.openfinance.entity.Liability;
import org.openfinance.entity.LiabilityTranche;
import org.openfinance.entity.MovementType;
import org.openfinance.entity.PropertyType;
import org.openfinance.entity.RealEstateProperty;
import org.openfinance.entity.TrancheStatus;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.User;
import org.openfinance.exception.RealEstatePropertyNotFoundException;
import org.openfinance.mapper.RealEstateMapper;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.LiabilityRepository;
import org.openfinance.repository.NetWorthRepository;
import org.openfinance.repository.RealEstateRepository;
import org.openfinance.repository.RealEstateValueHistoryRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionService;
import org.openfinance.util.ReportingClock;

/**
 * Unit tests for RealEstateService.
 *
 * <p>Tests CRUD operations, equity calculations, ROI calculations, authorization checks, and
 * validation.
 *
 * <p>Requirements: REQ-2.16.1 (Property Management), REQ-2.16.2 (Equity and ROI Calculations)
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("RealEstateService Unit Tests")
class RealEstateServiceTest {

    @Mock(lenient = true)
    private RealEstateRepository realEstateRepository;

    @Mock(lenient = true)
    private LiabilityRepository liabilityRepository;

    @Mock(lenient = true)
    private RealEstateMapper realEstateMapper;

    @Mock(lenient = true)
    private EncryptionService encryptionService;

    @Mock(lenient = true)
    private AssetService assetService;

    @Mock(lenient = true)
    private UserRepository userRepository;

    @Mock(lenient = true)
    private RealEstateValueHistoryRepository valueHistoryRepository;

    @Mock(lenient = true)
    private ExchangeRateService exchangeRateService;

    @Mock(lenient = true)
    private NetWorthRepository netWorthRepository;

    @Mock private OperationHistoryService operationHistoryService;
    @Mock private OwnershipRemovalPolicy removalPolicy;
    @Mock private AttachmentService attachmentService;

    @Mock private CurrencyRepository currencyRepository;

    @Mock private SearchTokenService searchTokenService;

    @Mock private DefaultCurrencyProvider defaultCurrencyProvider;

    @Mock private AssetFinancingService assetFinancingService;
    @Mock private org.openfinance.repository.LiabilityTrancheRepository liabilityTrancheRepository;
    @Mock private org.openfinance.repository.TransactionRepository transactionRepository;

    @Mock
    private org.openfinance.repository.PropertyStatusHistoryRepository
            propertyStatusHistoryRepository;

    @InjectMocks private RealEstateService realEstateService;

    private LocalDate purchaseDate;
    private Long userId;
    private Long propertyId;

    @BeforeEach
    void setUp() {
        purchaseDate = LocalDate.of(2020, 1, 15);
        userId = 1L;
        propertyId = 1L;
        org.mockito.Mockito.lenient()
                .when(assetFinancingService.propertyDebt(any(), any(), any(), any()))
                .thenReturn(BigDecimal.ZERO);
        org.mockito.Mockito.lenient()
                .when(exchangeRateService.convert(any(), eq("USD"), eq("USD")))
                .thenAnswer(inv -> inv.getArgument(0));
        org.mockito.Mockito.lenient()
                .when(exchangeRateService.getExchangeRate(eq("USD"), eq("USD"), any()))
                .thenReturn(BigDecimal.ONE);

        User defaultUser = User.builder().baseCurrency("USD").build();
        org.mockito.Mockito.lenient()
                .when(userRepository.findById(userId))
                .thenReturn(Optional.of(defaultUser));
        org.openfinance.testutil.DefaultCurrencyProviderMocks.stub(
                defaultCurrencyProvider, userRepository);
        org.springframework.test.util.ReflectionTestUtils.setField(
                realEstateService,
                "currencyConversionHelper",
                new CurrencyConversionHelper(
                        userRepository, defaultCurrencyProvider, exchangeRateService));
    }

    // ========== CREATE PROPERTY TESTS ==========

    @Test
    void preservesSubCentPropertyAppreciation() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Dinar property")
                        .currency("KWD")
                        .purchaseDate(purchaseDate)
                        .purchasePrice("12.345")
                        .currentValue("12.346")
                        .isActive(true)
                        .build();
        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, userId))
                .thenReturn(Optional.of(property));
        when(realEstateMapper.toResponse(property))
                .thenReturn(RealEstatePropertyResponse.builder().currency("KWD").build());
        when(exchangeRateService.getExchangeRate(eq("KWD"), eq("USD"), any()))
                .thenReturn(BigDecimal.ONE);
        RealEstatePropertyResponse result = realEstateService.getPropertyById(propertyId, userId);
        assertThat(result.getAppreciation()).isEqualByComparingTo("0.001");
    }

    @Test
    @DisplayName("Should create property successfully and encrypt sensitive fields")
    void shouldCreatePropertySuccessfully() {
        RealEstatePropertyRequest request =
                RealEstatePropertyRequest.builder()
                        .name("Downtown Apartment")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("123 Main St, New York, NY 10001")
                        .purchasePrice(new BigDecimal("500000.00"))
                        .currentValue(new BigDecimal("600000.00"))
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .rentalIncome(new BigDecimal("3000.00"))
                        .mortgageId(10L)
                        .latitude(new BigDecimal("40.7128"))
                        .longitude(new BigDecimal("-74.0060"))
                        .notes("Prime location")
                        .documents("contract.pdf,deed.pdf")
                        .build();

        RealEstateProperty mapped =
                RealEstateProperty.builder()
                        .propertyType(PropertyType.RESIDENTIAL)
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .mortgageId(10L)
                        .latitude(new BigDecimal("40.7128"))
                        .longitude(new BigDecimal("-74.0060"))
                        .isActive(true)
                        .build();

        RealEstateProperty saved =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Downtown Apartment")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("123 Main St, New York, NY 10001")
                        .purchasePrice("500000.00")
                        .currentValue("600000.00")
                        .rentalIncome("3000.00")
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .mortgageId(10L)
                        .latitude(new BigDecimal("40.7128"))
                        .longitude(new BigDecimal("-74.0060"))
                        .notes("Prime location")
                        .documents("contract.pdf,deed.pdf")
                        .isActive(true)
                        .createdAt(LocalDateTime.now())
                        .updatedAt(LocalDateTime.now())
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .mortgageId(10L)
                        .latitude(new BigDecimal("40.7128"))
                        .longitude(new BigDecimal("-74.0060"))
                        .isActive(true)
                        .build();

        when(liabilityRepository.existsByIdAndUserId(10L, userId)).thenReturn(true);
        when(realEstateRepository.findByIdAndUserId(propertyId, userId))
                .thenReturn(Optional.of(saved));
        when(realEstateMapper.toEntity(request)).thenReturn(mapped);
        when(realEstateRepository.save(any(RealEstateProperty.class))).thenReturn(saved);
        when(realEstateMapper.toResponse(saved)).thenReturn(mappedResponse);

        org.openfinance.dto.AssetResponse assetResponse = new org.openfinance.dto.AssetResponse();
        assetResponse.setId(100L);
        when(assetService.createPropertyAsset(
                        eq(userId), any(org.openfinance.dto.AssetRequest.class)))
                .thenReturn(assetResponse);

        RealEstatePropertyResponse created = realEstateService.createProperty(userId, request);

        assertThat(created).isNotNull();
        assertThat(created.getId()).isEqualTo(propertyId);
        assertThat(created.getName()).isEqualTo("Downtown Apartment");
        assertThat(created.getPropertyType()).isEqualTo(PropertyType.RESIDENTIAL);
        assertThat(created.getCurrentValue()).isEqualTo(new BigDecimal("600000.00"));

        verify(valueHistoryRepository).save(any());
        verify(realEstateRepository, org.mockito.Mockito.atLeastOnce())
                .save(any(RealEstateProperty.class));
    }

    @Test
    @DisplayName("Should create property without optional fields")
    void shouldCreatePropertyWithoutOptionalFields() {
        RealEstatePropertyRequest request =
                RealEstatePropertyRequest.builder()
                        .name("Vacant Land")
                        .propertyType(PropertyType.LAND)
                        .address("Rural Road, County")
                        .purchasePrice(new BigDecimal("50000.00"))
                        .currentValue(new BigDecimal("55000.00"))
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .build();

        RealEstateProperty mapped =
                RealEstateProperty.builder()
                        .propertyType(PropertyType.LAND)
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .isActive(true)
                        .build();

        RealEstateProperty saved =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Vacant Land")
                        .propertyType(PropertyType.LAND)
                        .address("Rural Road, County")
                        .purchasePrice("50000.00")
                        .currentValue("55000.00")
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .isActive(true)
                        .createdAt(LocalDateTime.now())
                        .updatedAt(LocalDateTime.now())
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.LAND)
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        when(realEstateMapper.toEntity(request)).thenReturn(mapped);
        when(realEstateRepository.save(any(RealEstateProperty.class))).thenReturn(saved);
        when(realEstateMapper.toResponse(saved)).thenReturn(mappedResponse);

        org.openfinance.dto.AssetResponse assetResponse = new org.openfinance.dto.AssetResponse();
        assetResponse.setId(100L);
        when(assetService.createPropertyAsset(
                        eq(userId), any(org.openfinance.dto.AssetRequest.class)))
                .thenReturn(assetResponse);

        RealEstatePropertyResponse created = realEstateService.createProperty(userId, request);

        assertThat(created).isNotNull();
    }

    @Test
    @DisplayName("Should validate null parameters on createProperty")
    void shouldValidateNullParametersOnCreate() {
        RealEstatePropertyRequest request = RealEstatePropertyRequest.builder().build();

        assertThatThrownBy(() -> realEstateService.createProperty(null, request))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("User ID cannot be null");

        assertThatThrownBy(() -> realEstateService.createProperty(userId, null))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Property request cannot be null");
    }

    // ========== UPDATE PROPERTY TESTS ==========

    @Test
    @DisplayName("Should update property successfully and re-encrypt fields")
    void shouldUpdatePropertySuccessfully() {
        RealEstatePropertyRequest request =
                RealEstatePropertyRequest.builder()
                        .name("Downtown Apartment Updated")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("123 Main St, New York, NY 10001")
                        .purchasePrice(new BigDecimal("500000.00"))
                        .currentValue(new BigDecimal("650000.00"))
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .rentalIncome(new BigDecimal("3200.00"))
                        .mortgageId(10L)
                        .notes("Updated notes")
                        .build();

        RealEstateProperty existing =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Old Name")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("Old Address")
                        .purchasePrice("400000.00")
                        .currentValue("500000.00")
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .isActive(true)
                        .build();

        RealEstateProperty updated =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Downtown Apartment Updated")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("123 Main St, New York, NY 10001")
                        .purchasePrice("500000.00")
                        .currentValue("650000.00")
                        .rentalIncome("3200.00")
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .mortgageId(10L)
                        .notes("Updated notes")
                        .isActive(true)
                        .updatedAt(LocalDateTime.now())
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .mortgageId(10L)
                        .isActive(true)
                        .purchasePrice(BigDecimal.ZERO)
                        .currentValue(BigDecimal.ZERO)
                        .build();

        when(liabilityRepository.existsByIdAndUserId(10L, userId)).thenReturn(true);
        when(realEstateRepository.findByIdAndUserId(propertyId, userId))
                .thenReturn(Optional.of(existing));
        when(realEstateRepository.save(any(RealEstateProperty.class))).thenReturn(updated);
        when(realEstateMapper.toResponse(updated)).thenReturn(mappedResponse);

        RealEstatePropertyResponse result =
                realEstateService.updateProperty(userId, propertyId, request);

        assertThat(result).isNotNull();
        verify(realEstateRepository).findByIdAndUserId(propertyId, userId);
        verify(realEstateMapper).updateEntityFromRequest(request, existing);
        verify(realEstateRepository).save(existing);
    }

    @Test
    @DisplayName("Should throw exception when updating non-existent property")
    void shouldThrowExceptionWhenUpdatingNonExistentProperty() {
        RealEstatePropertyRequest request =
                RealEstatePropertyRequest.builder()
                        .name("Downtown Apartment")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("123 Main St")
                        .purchasePrice(new BigDecimal("500000.00"))
                        .currentValue(new BigDecimal("600000.00"))
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .build();

        when(realEstateRepository.findByIdAndUserId(99L, userId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> realEstateService.updateProperty(99L, userId, request))
                .isInstanceOf(RealEstatePropertyNotFoundException.class)
                .hasMessageContaining("property not found");

        verify(realEstateRepository, never()).save(any());
    }

    // ========== DELETE PROPERTY TESTS ==========

    @Test
    @DisplayName(
            "Deleting an erroneous property removes its record and invalidates history from purchase")
    void shouldDeletePropertyFromPurchase() {
        RealEstateProperty existing =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Property Name")
                        .purchasePrice("500000")
                        .currentValue("600000")
                        .isActive(true)
                        .purchaseDate(purchaseDate)
                        .assetId(44L)
                        .build();
        when(realEstateRepository.findByIdAndUserId(propertyId, userId))
                .thenReturn(Optional.of(existing));
        realEstateService.deleteProperty(propertyId, userId);
        verify(realEstateRepository).delete(existing);
        verify(attachmentService)
                .deleteEntityAttachments(
                        org.openfinance.entity.EntityType.REAL_ESTATE, propertyId, userId);
        verify(assetService).deletePropertyAsset(44L, userId);
        verify(netWorthRepository)
                .deleteByUserIdAndSnapshotDateBetween(
                        userId, purchaseDate, org.openfinance.util.ReportingClock.today());
    }

    @Test
    @DisplayName("Should throw exception when deleting non-existent property")
    void shouldThrowExceptionWhenDeletingNonExistentProperty() {
        when(realEstateRepository.findByIdAndUserId(99L, userId)).thenReturn(Optional.empty());

        assertThatThrownBy(() -> realEstateService.deleteProperty(99L, userId))
                .isInstanceOf(RealEstatePropertyNotFoundException.class);

        verify(realEstateRepository, never()).save(any());
    }

    // ========== GET PROPERTY TESTS ==========

    @Test
    @DisplayName("Should get property by ID and decrypt fields")
    void shouldGetPropertyByIdAndDecrypt() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Office Building")
                        .propertyType(PropertyType.COMMERCIAL)
                        .address("456 Business Ave")
                        .purchasePrice("1000000.00")
                        .currentValue("1200000.00")
                        .rentalIncome("8000.00")
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .mortgageId(10L)
                        .latitude(new BigDecimal("40.7128"))
                        .longitude(new BigDecimal("-74.0060"))
                        .notes("Commercial space")
                        .documents("lease.pdf")
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.COMMERCIAL)
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .mortgageId(10L)
                        .latitude(new BigDecimal("40.7128"))
                        .longitude(new BigDecimal("-74.0060"))
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, userId))
                .thenReturn(Optional.of(property));
        when(realEstateMapper.toResponse(property)).thenReturn(mappedResponse);

        RealEstatePropertyResponse result = realEstateService.getPropertyById(propertyId, userId);

        assertThat(result).isNotNull();
        assertThat(result.getId()).isEqualTo(propertyId);
        assertThat(result.getName()).isEqualTo("Office Building");
        assertThat(result.getAddress()).isEqualTo("456 Business Ave");
        assertThat(result.getPurchasePrice()).isEqualTo(new BigDecimal("1000000.00"));
        assertThat(result.getCurrentValue()).isEqualTo(new BigDecimal("1200000.00"));
        assertThat(result.getRentalIncome()).isEqualTo(new BigDecimal("8000.00"));
    }

    @Test
    @DisplayName("Should throw exception when property not found")
    void shouldThrowExceptionWhenPropertyNotFound() {
        when(realEstateRepository.findByIdAndUserIdWithMortgage(99L, userId))
                .thenReturn(Optional.empty());

        assertThatThrownBy(() -> realEstateService.getPropertyById(99L, userId))
                .isInstanceOf(RealEstatePropertyNotFoundException.class)
                .hasMessageContaining("property not found");
    }

    // ========== GET PROPERTIES LIST TESTS ==========

    @Test
    @DisplayName("Should get all properties for user")
    void shouldGetAllPropertiesForUser() {
        RealEstateProperty property1 =
                RealEstateProperty.builder()
                        .id(1L)
                        .userId(userId)
                        .name("Residential Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("123 Main St")
                        .purchasePrice("400000.00")
                        .currentValue("500000.00")
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        RealEstateProperty property2 =
                RealEstateProperty.builder()
                        .id(2L)
                        .userId(userId)
                        .name("Commercial Property")
                        .propertyType(PropertyType.COMMERCIAL)
                        .address("456 Business Ave")
                        .purchasePrice("800000.00")
                        .currentValue("900000.00")
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse response1 =
                RealEstatePropertyResponse.builder()
                        .id(1L)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse response2 =
                RealEstatePropertyResponse.builder()
                        .id(2L)
                        .userId(userId)
                        .propertyType(PropertyType.COMMERCIAL)
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByUserIdAndIsActive(userId, true))
                .thenReturn(List.of(property1, property2));
        when(realEstateMapper.toResponse(property1)).thenReturn(response1);
        when(realEstateMapper.toResponse(property2)).thenReturn(response2);

        List<RealEstatePropertyResponse> results =
                realEstateService.getPropertiesByUserId(userId, null, false);

        assertThat(results).hasSize(2);
        verify(realEstateRepository).findByUserIdAndIsActive(userId, true);
    }

    @Test
    @DisplayName("Should filter properties by type")
    void shouldFilterPropertiesByType() {
        RealEstateProperty property1 =
                RealEstateProperty.builder()
                        .id(1L)
                        .userId(userId)
                        .name("Residential Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("123 Main St")
                        .purchasePrice("400000.00")
                        .currentValue("500000.00")
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse response1 =
                RealEstatePropertyResponse.builder()
                        .id(1L)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByUserIdAndPropertyTypeAndIsActive(
                        userId, PropertyType.RESIDENTIAL, true))
                .thenReturn(List.of(property1));
        when(realEstateMapper.toResponse(property1)).thenReturn(response1);

        List<RealEstatePropertyResponse> results =
                realEstateService.getPropertiesByUserId(userId, PropertyType.RESIDENTIAL, false);

        assertThat(results).hasSize(1);
        verify(realEstateRepository)
                .findByUserIdAndPropertyTypeAndIsActive(userId, PropertyType.RESIDENTIAL, true);
    }

    @Test
    @DisplayName("Should filter active properties only")
    void shouldFilterActivePropertiesOnly() {
        RealEstateProperty property1 =
                RealEstateProperty.builder()
                        .id(1L)
                        .userId(userId)
                        .name("Active Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .address("123 Main St")
                        .purchasePrice("400000.00")
                        .currentValue("500000.00")
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse response1 =
                RealEstatePropertyResponse.builder()
                        .id(1L)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("USD")
                        .purchaseDate(purchaseDate)
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByUserIdAndIsActive(userId, true))
                .thenReturn(List.of(property1));
        when(realEstateMapper.toResponse(property1)).thenReturn(response1);

        List<RealEstatePropertyResponse> results =
                realEstateService.getPropertiesByUserId(userId, null, false);

        assertThat(results).hasSize(1);
        verify(realEstateRepository).findByUserIdAndIsActive(userId, true);
    }

    // ========== EQUITY CALCULATION TESTS ==========

    @Test
    @DisplayName("Should calculate equity with mortgage correctly")
    void shouldCalculateEquityWithMortgage() {
        Liability mortgage = new Liability();
        mortgage.setId(10L);
        mortgage.setUserId(userId);
        mortgage.setCurrentBalance("350000.00");
        mortgage.setCurrency("USD");

        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("600000.00")
                        .purchasePrice("500000.00")
                        .currency("USD")
                        .mortgageId(10L)
                        .mortgage(mortgage)
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, userId))
                .thenReturn(Optional.of(property));

        when(assetFinancingService.propertyDebt(userId, null, 10L, "USD"))
                .thenReturn(new BigDecimal("350000.00"));
        PropertyEquityResponse equity = realEstateService.calculateEquity(propertyId, userId);

        assertThat(equity).isNotNull();
        assertThat(equity.getPropertyId()).isEqualTo(propertyId);
        assertThat(equity.getCurrentValue()).isEqualTo(new BigDecimal("600000.00"));
        assertThat(equity.getMortgageBalance()).isEqualTo(new BigDecimal("350000.00"));
        assertThat(equity.getEquity()).isEqualTo(new BigDecimal("250000.00"));
        assertThat(equity.getEquityPercentage()).isEqualByComparingTo(new BigDecimal("41.67"));
        assertThat(equity.getLoanToValueRatio()).isEqualByComparingTo(new BigDecimal("58.33"));
    }

    @Test
    @DisplayName("Should calculate equity without mortgage correctly")
    void shouldCalculateEquityWithoutMortgage() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("600000.00")
                        .purchasePrice("500000.00")
                        .currency("USD")
                        .mortgageId(null)
                        .mortgage(null)
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, userId))
                .thenReturn(Optional.of(property));

        PropertyEquityResponse equity = realEstateService.calculateEquity(propertyId, userId);

        assertThat(equity).isNotNull();
        assertThat(equity.getCurrentValue()).isEqualTo(new BigDecimal("600000.00"));
        assertThat(equity.getMortgageBalance()).isEqualTo(BigDecimal.ZERO);
        assertThat(equity.getEquity()).isEqualTo(new BigDecimal("600000.00"));
        assertThat(equity.getEquityPercentage()).isEqualByComparingTo(new BigDecimal("100.00"));
        assertThat(equity.getLoanToValueRatio()).isEqualByComparingTo(BigDecimal.ZERO);
    }

    // ========== ROI CALCULATION TESTS ==========

    @ParameterizedTest
    @CsvSource({"2027-01-01, 6, 83", "2027-01-15, 7, 84"})
    @DisplayName(
            "Rental ROI counts complete years and months before and on the purchase anniversary")
    void shouldCalculateROIWithRentalIncome(LocalDate today, long yearsOwned, long monthsOwned) {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Property Name")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("650000.00")
                        .purchasePrice("500000.00")
                        .rentalIncome("3000.00")
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByIdAndUserId(propertyId, userId))
                .thenReturn(Optional.of(property));

        PropertyROIResponse roi;
        Clock clock = Clock.fixed(today.atStartOfDay().toInstant(ZoneOffset.UTC), ZoneOffset.UTC);
        try (ReportingClock.Scope ignored = ReportingClock.use(clock)) {
            roi = realEstateService.calculateROI(propertyId, userId);
        }

        assertThat(roi).isNotNull();
        assertThat(roi.getPropertyId()).isEqualTo(propertyId);
        assertThat(roi.getPurchasePrice()).isEqualTo(new BigDecimal("500000.00"));
        assertThat(roi.getCurrentValue()).isEqualTo(new BigDecimal("650000.00"));
        assertThat(roi.getAppreciation()).isEqualTo(new BigDecimal("150000.00"));
        assertThat(roi.getMonthlyRentalIncome()).isEqualTo(new BigDecimal("3000.00"));
        assertThat(roi.getYearsOwned()).isEqualTo(yearsOwned);

        BigDecimal expectedTotalRental =
                new BigDecimal("3000.00").multiply(new BigDecimal(monthsOwned));
        assertThat(roi.getTotalRentalIncome()).isEqualByComparingTo(expectedTotalRental);
    }

    @Test
    @DisplayName("Should calculate ROI without rental income correctly")
    void shouldCalculateROIWithoutRentalIncome() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Land Parcel")
                        .propertyType(PropertyType.LAND)
                        .currentValue("75000.00")
                        .purchasePrice("50000.00")
                        .rentalIncome(null)
                        .purchaseDate(purchaseDate)
                        .currency("USD")
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByIdAndUserId(propertyId, userId))
                .thenReturn(Optional.of(property));

        PropertyROIResponse roi = realEstateService.calculateROI(propertyId, userId);

        assertThat(roi).isNotNull();
        assertThat(roi.getPurchasePrice()).isEqualTo(new BigDecimal("50000.00"));
        assertThat(roi.getCurrentValue()).isEqualTo(new BigDecimal("75000.00"));
        assertThat(roi.getAppreciation()).isEqualTo(new BigDecimal("25000.00"));
        assertThat(roi.getMonthlyRentalIncome()).isNull();
        assertThat(roi.getTotalRentalIncome()).isNull();
        assertThat(roi.getTotalROI()).isEqualByComparingTo(new BigDecimal("50.00"));
    }

    // ========== VALUE ESTIMATION TESTS ==========

    @Test
    @DisplayName("Should update property value successfully")
    void shouldUpdatePropertyValueSuccessfully() {
        BigDecimal newValue = new BigDecimal("680000.00");

        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Property Name")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("600000.00")
                        .purchasePrice("600000.00")
                        .currency("USD")
                        .isActive(true)
                        .build();

        RealEstateProperty updated =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Property Name")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("680000.00")
                        .purchasePrice("600000.00")
                        .currency("USD")
                        .isActive(true)
                        .updatedAt(LocalDateTime.now())
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("USD")
                        .isActive(true)
                        .build();

        when(realEstateRepository.findByIdAndUserId(propertyId, userId))
                .thenReturn(Optional.of(property));
        when(realEstateRepository.save(property)).thenReturn(updated);
        when(realEstateMapper.toResponse(updated)).thenReturn(mappedResponse);

        RealEstatePropertyResponse result =
                realEstateService.estimateValue(propertyId, userId, newValue);

        assertThat(result).isNotNull();
        verify(realEstateRepository).save(property);
    }

    @Test
    @DisplayName("Should validate new value is positive")
    void shouldValidateNewValueIsPositive() {
        BigDecimal negativeValue = new BigDecimal("-100.00");

        assertThatThrownBy(() -> realEstateService.estimateValue(propertyId, userId, negativeValue))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("New value must be non-negative");

        verify(realEstateRepository, never()).save(any());
    }

    // ========== AUTHORIZATION TESTS ==========

    @Test
    @DisplayName("Should enforce user authorization on property access")
    void shouldEnforceUserAuthorizationOnPropertyAccess() {
        Long unauthorizedUserId = 999L;

        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, unauthorizedUserId))
                .thenReturn(Optional.empty());

        assertThatThrownBy(() -> realEstateService.getPropertyById(propertyId, unauthorizedUserId))
                .isInstanceOf(RealEstatePropertyNotFoundException.class)
                .hasMessageContaining("property not found");

        verify(realEstateRepository).findByIdAndUserIdWithMortgage(propertyId, unauthorizedUserId);
    }

    // Secondary currency conversion tests (REQ-4.4, REQ-4.5, REQ-4.6)

    @Test
    @DisplayName(
            "Should populate secondary currency fields when secondary currency is configured and differs from native")
    void shouldPopulateSecondaryCurrencyFieldsWhenConfigured() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("My Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("500000.00")
                        .purchasePrice("400000.00")
                        .currency("EUR")
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("EUR")
                        .isActive(true)
                        .build();

        User user = User.builder().baseCurrency("USD").secondaryCurrency("JPY").build();

        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, userId))
                .thenReturn(Optional.of(property));
        when(realEstateMapper.toResponse(property)).thenReturn(mappedResponse);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(exchangeRateService.getExchangeRate("EUR", "USD", null))
                .thenReturn(new BigDecimal("1.1"));
        when(exchangeRateService.convert(new BigDecimal("500000.00"), "EUR", "USD"))
                .thenReturn(new BigDecimal("550000.00"));
        when(exchangeRateService.getExchangeRate("EUR", "JPY", null))
                .thenReturn(new BigDecimal("155.0"));
        when(exchangeRateService.convert(new BigDecimal("500000.00"), "EUR", "JPY"))
                .thenReturn(new BigDecimal("77500000.00"));

        RealEstatePropertyResponse result = realEstateService.getPropertyById(propertyId, userId);

        assertThat(result.getValueInSecondaryCurrency())
                .isEqualByComparingTo(new BigDecimal("77500000.00"));
        assertThat(result.getSecondaryCurrency()).isEqualTo("JPY");
        assertThat(result.getSecondaryExchangeRate()).isEqualByComparingTo(new BigDecimal("155.0"));
        assertThat(result.getIsConverted()).isTrue();
        assertThat(result.getValueInBaseCurrency())
                .isEqualByComparingTo(new BigDecimal("550000.00"));
    }

    @Test
    @DisplayName(
            "Should set secondary fields to null when native currency equals secondary currency")
    void shouldSkipSecondaryCurrencyConversionWhenNativeEqualsSecondary() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("My Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("500000.00")
                        .purchasePrice("400000.00")
                        .currency("EUR")
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("EUR")
                        .isActive(true)
                        .build();

        User user = User.builder().baseCurrency("USD").secondaryCurrency("EUR").build();

        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, userId))
                .thenReturn(Optional.of(property));
        when(realEstateMapper.toResponse(property)).thenReturn(mappedResponse);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(exchangeRateService.getExchangeRate("EUR", "USD", null))
                .thenReturn(new BigDecimal("1.1"));
        when(exchangeRateService.convert(new BigDecimal("500000.00"), "EUR", "USD"))
                .thenReturn(new BigDecimal("550000.00"));

        RealEstatePropertyResponse result = realEstateService.getPropertyById(propertyId, userId);

        assertThat(result.getValueInSecondaryCurrency()).isNull();
        assertThat(result.getSecondaryCurrency()).isEqualTo("EUR");
        assertThat(result.getSecondaryExchangeRate()).isNull();
        assertThat(result.getIsConverted()).isTrue();
        assertThat(result.getValueInBaseCurrency())
                .isEqualByComparingTo(new BigDecimal("550000.00"));
        verify(exchangeRateService, never()).convert(new BigDecimal("500000.00"), "EUR", "EUR");
    }

    @Test
    @DisplayName(
            "Should leave valueInSecondaryCurrency null but set secondaryCurrency when secondary rate is unavailable")
    void shouldLeaveSecondaryAmountNullWhenSecondaryRateUnavailable() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("My Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("500000.00")
                        .purchasePrice("400000.00")
                        .currency("EUR")
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("EUR")
                        .isActive(true)
                        .build();

        User user = User.builder().baseCurrency("USD").secondaryCurrency("JPY").build();

        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, userId))
                .thenReturn(Optional.of(property));
        when(realEstateMapper.toResponse(property)).thenReturn(mappedResponse);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(exchangeRateService.getExchangeRate("EUR", "USD", null))
                .thenReturn(new BigDecimal("1.1"));
        when(exchangeRateService.convert(new BigDecimal("500000.00"), "EUR", "USD"))
                .thenReturn(new BigDecimal("550000.00"));
        when(exchangeRateService.convert(new BigDecimal("500000.00"), "EUR", "JPY"))
                .thenThrow(new RuntimeException("JPY rate unavailable"));

        RealEstatePropertyResponse result = realEstateService.getPropertyById(propertyId, userId);

        assertThat(result.getValueInSecondaryCurrency()).isNull();
        assertThat(result.getSecondaryCurrency()).isEqualTo("JPY");
        assertThat(result.getIsConverted()).isTrue();
        assertThat(result.getValueInBaseCurrency())
                .isEqualByComparingTo(new BigDecimal("550000.00"));
    }

    @Test
    @DisplayName("Should leave all secondary fields null when no secondary currency is configured")
    void shouldLeaveSecondaryFieldsNullWhenNoSecondaryCurrencyConfigured() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("My Property")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currentValue("500000.00")
                        .purchasePrice("400000.00")
                        .currency("EUR")
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse mappedResponse =
                RealEstatePropertyResponse.builder()
                        .id(propertyId)
                        .userId(userId)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .currency("EUR")
                        .isActive(true)
                        .build();

        User user = User.builder().baseCurrency("USD").build();

        when(realEstateRepository.findByIdAndUserIdWithMortgage(propertyId, userId))
                .thenReturn(Optional.of(property));
        when(realEstateMapper.toResponse(property)).thenReturn(mappedResponse);
        when(userRepository.findById(userId)).thenReturn(Optional.of(user));
        when(exchangeRateService.getExchangeRate("EUR", "USD", null))
                .thenReturn(new BigDecimal("1.1"));
        when(exchangeRateService.convert(new BigDecimal("500000.00"), "EUR", "USD"))
                .thenReturn(new BigDecimal("550000.00"));

        RealEstatePropertyResponse result = realEstateService.getPropertyById(propertyId, userId);

        assertThat(result.getValueInSecondaryCurrency()).isNull();
        assertThat(result.getSecondaryCurrency()).isNull();
        assertThat(result.getSecondaryExchangeRate()).isNull();
        assertThat(result.getIsConverted()).isTrue();
        assertThat(result.getValueInBaseCurrency())
                .isEqualByComparingTo(new BigDecimal("550000.00"));
    }

    @Test
    @DisplayName("Should create property with JPY currency (zero decimal)")
    void shouldCreatePropertyWithJpyCurrency() {
        // Given
        RealEstatePropertyRequest jpyRequest =
                RealEstatePropertyRequest.builder()
                        .name("Tokyo Apartment")
                        .address("Shibuya, Tokyo")
                        .propertyType(PropertyType.RESIDENTIAL)
                        .purchasePrice(new BigDecimal("50000000"))
                        .currentValue(new BigDecimal("55000000"))
                        .currency("JPY")
                        .purchaseDate(LocalDate.of(2021, 4, 1))
                        .build();

        RealEstateProperty jpyMapped =
                RealEstateProperty.builder()
                        .name("Tokyo Apartment")
                        .currency("JPY")
                        .purchasePrice("50000000")
                        .currentValue("55000000")
                        .build();

        RealEstateProperty jpySaved =
                RealEstateProperty.builder()
                        .id(100L)
                        .userId(userId)
                        .name("Tokyo Apartment")
                        .currency("JPY")
                        .purchasePrice("50000000")
                        .currentValue("55000000")
                        .isActive(true)
                        .build();

        RealEstatePropertyResponse jpyResponse =
                RealEstatePropertyResponse.builder()
                        .id(100L)
                        .userId(userId)
                        .name("Tokyo Apartment")
                        .currency("JPY")
                        .isActive(true)
                        .build();

        org.openfinance.dto.AssetResponse assetResponse = new org.openfinance.dto.AssetResponse();
        assetResponse.setId(100L);
        when(assetService.createPropertyAsset(
                        eq(userId), any(org.openfinance.dto.AssetRequest.class)))
                .thenReturn(assetResponse);

        when(realEstateMapper.toEntity(jpyRequest)).thenReturn(jpyMapped);
        when(realEstateRepository.save(any(RealEstateProperty.class))).thenReturn(jpySaved);
        when(realEstateMapper.toResponse(jpySaved)).thenReturn(jpyResponse);

        // When
        RealEstatePropertyResponse result = realEstateService.createProperty(userId, jpyRequest);

        // Then
        assertThat(result).isNotNull();
        assertThat(result.getCurrency()).isEqualTo("JPY");
        verify(realEstateRepository, org.mockito.Mockito.atLeastOnce())
                .save(any(RealEstateProperty.class));
    }

    @Test
    void rejectsImprovementBeforePropertyAcquisition() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .purchaseDate(LocalDate.of(2025, 7, 1))
                        .build();
        when(realEstateRepository.findByIdAndUserId(propertyId, userId))
                .thenReturn(Optional.of(property));
        assertThrows(
                org.openfinance.exception.InvalidTransactionException.class,
                () ->
                        realEstateService.applyCapitalImprovement(
                                propertyId,
                                userId,
                                BigDecimal.TEN,
                                LocalDate.of(2025, 6, 1),
                                "EUR"));
        verify(realEstateRepository, never()).save(any());
    }

    private RealEstateProperty editableProperty() {
        RealEstateProperty property =
                RealEstateProperty.builder()
                        .id(propertyId)
                        .userId(userId)
                        .name("Home")
                        .currency("USD")
                        .purchasePrice("100")
                        .currentValue("120")
                        .purchaseDate(purchaseDate)
                        .propertyType(PropertyType.RESIDENTIAL)
                        .isActive(true)
                        .build();
        when(realEstateRepository.findByIdAndUserId(propertyId, userId))
                .thenReturn(Optional.of(property));
        when(realEstateRepository.save(any())).thenAnswer(invocation -> invocation.getArgument(0));
        when(realEstateMapper.toResponse(property))
                .thenAnswer(
                        invocation ->
                                RealEstatePropertyResponse.builder()
                                        .id(propertyId)
                                        .currency(property.getCurrency())
                                        .build());
        return property;
    }

    private RealEstatePropertyRequest.RealEstatePropertyRequestBuilder propertyEdit() {
        return RealEstatePropertyRequest.builder()
                .name("Home")
                .address("")
                .propertyType(PropertyType.RESIDENTIAL)
                .purchasePrice(new BigDecimal("100"))
                .currentValue(new BigDecimal("120"))
                .currency("USD");
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "other-user",
                "account-disbursement",
                "no-property",
                "planned",
                "already-capitalized"
            })
    void invalidDirectDrawCannotBeCapitalized(String invalid) {
        LiabilityTranche tranche =
                LiabilityTranche.builder()
                        .id(3L)
                        .userId(userId)
                        .realEstateId(propertyId)
                        .directDisbursement(true)
                        .status(TrancheStatus.DRAWN)
                        .drawnAmount(BigDecimal.TEN)
                        .build();
        switch (invalid) {
            case "other-user" -> tranche.setUserId(999L);
            case "account-disbursement" -> tranche.setDirectDisbursement(false);
            case "no-property" -> tranche.setRealEstateId(null);
            case "planned" -> tranche.setStatus(TrancheStatus.PLANNED);
            case "already-capitalized" -> tranche.setCapitalizedAmount(BigDecimal.ZERO);
            default -> throw new AssertionError(invalid);
        }
        assertThatThrownBy(() -> realEstateService.capitalizeDirectDraw(userId, tranche, true))
                .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class);
        verify(liabilityTrancheRepository, never()).save(any());
        verify(valueHistoryRepository, never()).save(any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"CAPITAL_IMPROVEMENT", "MAINTENANCE"})
    void acquisitionCannotBeMovedPastRecordedUpkeep(MovementType movement) {
        editableProperty();
        when(transactionRepository.findByRealEstateIdAndUserId(propertyId, userId))
                .thenReturn(
                        List.of(
                                Transaction.builder()
                                        .date(purchaseDate.plusDays(1))
                                        .movementType(movement)
                                        .build()));
        RealEstatePropertyRequest request =
                propertyEdit().purchaseDate(purchaseDate.plusDays(2)).build();
        assertThatThrownBy(() -> realEstateService.updateProperty(propertyId, userId, request))
                .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class)
                .hasMessageContaining("Acquisition cannot follow");
        verify(realEstateRepository, never()).save(any());
    }

    @ParameterizedTest
    @CsvSource({"-1,true", "0,true", "1,false"})
    void acquisitionMayBeOnOrBeforeADirectDraw(int offset, boolean allowed) {
        editableProperty();
        when(liabilityTrancheRepository.findByRealEstateIdAndUserId(propertyId, userId))
                .thenReturn(
                        List.of(
                                LiabilityTranche.builder()
                                        .status(TrancheStatus.DRAWN)
                                        .capitalizedAmount(BigDecimal.TEN)
                                        .drawnDate(purchaseDate)
                                        .build()));
        RealEstatePropertyRequest request =
                propertyEdit().purchaseDate(purchaseDate.plusDays(offset)).build();
        if (allowed) {
            realEstateService.updateProperty(propertyId, userId, request);
            verify(realEstateMapper)
                    .updateEntityFromRequest(
                            request,
                            realEstateRepository
                                    .findByIdAndUserId(propertyId, userId)
                                    .orElseThrow());
            verify(realEstateRepository).save(any());
        } else {
            assertThatThrownBy(() -> realEstateService.updateProperty(propertyId, userId, request))
                    .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class);
            verify(realEstateRepository, never()).save(any());
        }
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "active-draw",
                "reversed-draw",
                "planned-draw",
                "zero-capitalized",
                "uncapitalized"
            })
    void onlyUnreversedCapitalizedDrawsLockThePropertyCurrency(String state) {
        editableProperty();
        LiabilityTranche tranche =
                LiabilityTranche.builder()
                        .status(TrancheStatus.DRAWN)
                        .capitalizedAmount(BigDecimal.TEN)
                        .drawnDate(purchaseDate)
                        .build();
        switch (state) {
            case "reversed-draw" -> tranche.setReversedDate(purchaseDate.plusDays(1));
            case "planned-draw" -> tranche.setStatus(TrancheStatus.PLANNED);
            case "zero-capitalized" -> tranche.setCapitalizedAmount(BigDecimal.ZERO);
            case "uncapitalized" -> tranche.setCapitalizedAmount(null);
            default -> {}
        }
        when(liabilityTrancheRepository.findByRealEstateIdAndUserId(propertyId, userId))
                .thenReturn(List.of(tranche));
        RealEstatePropertyRequest request = propertyEdit().currency("EUR").build();
        if (state.equals("active-draw")) {
            assertThatThrownBy(() -> realEstateService.updateProperty(propertyId, userId, request))
                    .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class)
                    .hasMessageContaining("correcting its currency");
            verify(realEstateRepository, never()).save(any());
        } else {
            realEstateService.updateProperty(propertyId, userId, request);
            verify(realEstateRepository).save(any());
        }
    }

    @Test
    void linkedCashMovementsAlsoLockPropertyCurrency() {
        editableProperty();
        when(transactionRepository.findByRealEstateIdAndUserId(propertyId, userId))
                .thenReturn(List.of(Transaction.builder().id(4L).build()));
        assertThatThrownBy(
                        () ->
                                realEstateService.updateProperty(
                                        propertyId,
                                        userId,
                                        RealEstatePropertyRequest.builder()
                                                .currency("EUR")
                                                .build()))
                .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class);
        verify(realEstateRepository, never()).save(any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"other-active", "other-inactive", "same-property"})
    void mortgageCannotHaveTwoActivePrimaryProperties(String state) {
        editableProperty();
        Liability mortgage = new Liability();
        mortgage.setId(2L);
        mortgage.setUserId(userId);
        when(liabilityRepository.findByIdAndUserId(2L, userId)).thenReturn(Optional.of(mortgage));
        when(liabilityRepository.existsByIdAndUserId(2L, userId)).thenReturn(true);
        when(realEstateRepository.findByMortgageId(2L))
                .thenReturn(
                        List.of(
                                RealEstateProperty.builder()
                                        .id(state.equals("same-property") ? propertyId : 90L)
                                        .isActive(!state.equals("other-inactive"))
                                        .build()));
        RealEstatePropertyRequest request = propertyEdit().mortgageId(2L).build();
        if (state.equals("other-active")) {
            assertThatThrownBy(() -> realEstateService.updateProperty(propertyId, userId, request))
                    .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class)
                    .hasMessageContaining("already has a primary property");
            verify(realEstateRepository, never()).save(any());
        } else {
            realEstateService.updateProperty(propertyId, userId, request);
            verify(realEstateRepository).save(any());
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"PURCHASE", "GIFT"})
    void plansCannotBecomeOwnedWithoutReviewingFunding(AcquisitionType acquisition) {
        editableProperty().setAcquisitionType(AcquisitionType.PLANNED);
        assertThatThrownBy(
                        () ->
                                realEstateService.updateProperty(
                                        propertyId,
                                        userId,
                                        RealEstatePropertyRequest.builder()
                                                .acquisitionType(acquisition)
                                                .build()))
                .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class)
                .hasMessageContaining("Complete purchase");
        verify(realEstateRepository, never()).save(any());
    }

    @ParameterizedTest
    @ValueSource(strings = {"0", "0.01"})
    void onlyZeroValuationIsAllowedOnAPlannedProperty(String value) {
        editableProperty().setAcquisitionType(AcquisitionType.PLANNED);
        if (value.equals("0")) {
            realEstateService.estimateValue(propertyId, userId, BigDecimal.ZERO);
            verify(realEstateRepository).save(any());
        } else {
            assertThatThrownBy(
                            () ->
                                    realEstateService.estimateValue(
                                            propertyId, userId, new BigDecimal(value)))
                    .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class);
            verify(realEstateRepository, never()).save(any());
        }
    }

    @ParameterizedTest
    @ValueSource(strings = {"planned", "different-currency"})
    void improvementsMustBelongToAnAcquiredPropertyInTheSameCurrency(String invalid) {
        RealEstateProperty property = editableProperty();
        if (invalid.equals("planned")) property.setAcquisitionType(AcquisitionType.PLANNED);
        assertThatThrownBy(
                        () ->
                                realEstateService.applyCapitalImprovement(
                                        propertyId,
                                        userId,
                                        BigDecimal.TEN,
                                        purchaseDate,
                                        invalid.equals("different-currency") ? "EUR" : "USD"))
                .isInstanceOf(org.openfinance.exception.InvalidTransactionException.class);
        verify(valueHistoryRepository, never()).save(any());
    }

    @ParameterizedTest
    @ValueSource(
            strings = {
                "unknown-gift-value",
                "zero-cost",
                "undated",
                "zero-rent",
                "zero-current-value"
            })
    void roiDoesNotInventReturnsFromMissingOrZeroBases(String scenario) {
        RealEstateProperty property = editableProperty();
        switch (scenario) {
            case "unknown-gift-value" -> property.setAcquisitionType(AcquisitionType.GIFT);
            case "zero-cost" -> property.setPurchasePrice("0");
            case "undated" -> property.setPurchaseDate(null);
            case "zero-rent" -> property.setRentalIncome("0");
            case "zero-current-value" -> {
                property.setCurrentValue("0");
                property.setRentalIncome("5");
            }
            default -> throw new AssertionError(scenario);
        }
        PropertyROIResponse result = realEstateService.calculateROI(propertyId, userId);
        switch (scenario) {
            case "unknown-gift-value", "zero-cost" -> {
                assertThat(result.getAppreciationPercentage()).isNull();
                assertThat(result.getTotalROI()).isNull();
            }
            case "undated" -> {
                assertThat(result.getYearsOwned()).isZero();
                assertThat(result.getAnnualizedReturn()).isNull();
            }
            case "zero-rent" -> assertThat(result.isRentalProperty()).isFalse();
            case "zero-current-value" -> assertThat(result.getRentalYield()).isNull();
            default -> throw new AssertionError(scenario);
        }
    }
}
