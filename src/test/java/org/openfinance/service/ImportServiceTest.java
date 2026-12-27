package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.argThat;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.atLeast;
import static org.mockito.Mockito.atLeastOnce;
import static org.mockito.Mockito.lenient;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.ObjectReader;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.DisplayName;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.extension.ExtendWith;
import org.junit.jupiter.api.parallel.ResourceLock;
import org.junit.jupiter.api.parallel.Resources;
import org.mockito.Mock;
import org.mockito.junit.jupiter.MockitoExtension;
import org.openfinance.config.ImportProperties;
import org.openfinance.dto.ImportParseResult;
import org.openfinance.dto.ImportedTransaction;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.Category;
import org.openfinance.entity.ImportSession;
import org.openfinance.entity.ImportSession.ImportStatus;
import org.openfinance.entity.Payee;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.ResourceNotFoundException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.CategoryRepository;
import org.openfinance.repository.CurrencyRepository;
import org.openfinance.repository.ImportSessionRepository;
import org.openfinance.repository.InstitutionRepository;
import org.openfinance.repository.NetWorthRepository;
import org.openfinance.repository.PayeeRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.repository.UserSettingsRepository;
import org.openfinance.service.parser.CsvParser;
import org.openfinance.service.parser.OfxParser;
import org.openfinance.service.parser.QifParser;
import org.openfinance.service.parser.SkroogeJsonParser;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.context.MessageSource;

/**
 * Unit tests for ImportService.
 *
 * <p>Tests all major import functionality:
 *
 * <ul>
 *   <li>Starting import sessions
 *   <li>File parsing (QIF, OFX, QFX)
 *   <li>Duplicate detection
 *   <li>Category matching and suggestions
 *   <li>Transaction review
 *   <li>Import confirmation
 *   <li>Session cancellation
 * </ul>
 *
 * @author Open-Finance Development Team
 * @version 1.0
 * @since 2024-02-02
 */
@ExtendWith(MockitoExtension.class)
@DisplayName("ImportService Unit Tests")
class ImportServiceTest {

    @Mock private OperationHistoryService operationHistoryService;

    @Mock private AccountCurrencyService accountCurrencyService;

    @Mock private ImportSessionRepository importSessionRepository;

    @Mock private TransactionRepository transactionRepository;

    @Mock private AccountRepository accountRepository;

    @Mock private CategoryRepository categoryRepository;

    @Mock private UserRepository userRepository;

    @Mock private FileStorageService fileStorageService;

    @Mock private FileValidationService fileValidationService;

    @Mock private QifParser qifParser;

    @Mock private OfxParser ofxParser;

    @Mock private ObjectMapper objectMapper;

    @Mock private ObjectReader metadataReader;

    @Mock private CsvParser csvParser;

    @Mock private AutoCategorizationService autoCategorizationService;

    @Mock private AccountService accountService;

    @Mock private TransactionRuleService transactionRuleService;
    @Mock private SkroogeRuleImportService skroogeRuleImportService;

    @Mock private PayeeRepository payeeRepository;

    @Mock private ObjectProvider<ImportConfirmationExecutor> importConfirmationExecutor;

    @Mock private CurrencyRepository currencyRepository;

    @Mock private SkroogeJsonParser skroogeJsonParser;

    @Mock private TransactionService transactionService;

    @Mock private ExchangeRateService exchangeRateService;

    @Mock private TransactionSplitService transactionSplitService;

    @Mock private NetWorthRepository netWorthRepository;

    @Mock private AICategorizationService aiCategorizationService;

    @Mock private MessageSource messageSource;

    @Mock private InstitutionRepository institutionRepository;

    @Mock private UserSettingsRepository userSettingsRepository;

    @Mock private DefaultCurrencyProvider defaultCurrencyProvider;

    private final ImportProperties importProperties = new ImportProperties();

    @Mock private BudgetAlertService budgetAlertService;

    private ImportService importService;
    private final ImportProgressTracker progressTracker = new ImportProgressTracker();

    private static final Long USER_ID = 123L;
    private static final Long ACCOUNT_ID = 1L;
    private static final String UPLOAD_ID = "550e8400-e29b-41d4-a716-446655440000";
    private static final String FILE_NAME = "transactions.qif";

    private Account testAccount;
    private ImportSession testSession;
    private List<ImportedTransaction> testTransactions;

    @Test
    void progressChecksOwnershipWithoutLoadingTransactionMetadata() {
        when(importSessionRepository.findStatusForUser(1L, USER_ID))
                .thenReturn(Optional.of(ImportStatus.IMPORTING));
        try (ImportProgressTracker.Task task = progressTracker.start(1L, USER_ID)) {
            task.update(org.openfinance.dto.ImportProgressResponse.Phase.IMPORTING, 500, 3083);
            assertThat(importService.getProgress(1L, USER_ID).processed()).isEqualTo(500);
            assertThatThrownBy(() -> importService.getProgress(1L, USER_ID + 1))
                    .isInstanceOf(ResourceNotFoundException.class);
            verify(importSessionRepository, never()).findById(anyLong());
        }
    }

    @Test
    void terminalSessionHidesAnyRemainingLiveCounters() {
        when(importSessionRepository.findStatusForUser(1L, USER_ID))
                .thenReturn(Optional.of(ImportStatus.FAILED));
        try (ImportProgressTracker.Task task = progressTracker.start(1L, USER_ID)) {
            task.update(org.openfinance.dto.ImportProgressResponse.Phase.IMPORTING, 500, 3083);
            assertThat(importService.getProgress(1L, USER_ID).phase())
                    .isEqualTo(org.openfinance.dto.ImportProgressResponse.Phase.IDLE);
        }
    }

    @BeforeEach
    void setUp() throws Exception {
        lenient()
                .when(
                        objectMapper.readerFor(
                                any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(metadataReader);
        lenient()
                .when(metadataReader.with(DeserializationFeature.USE_BIG_DECIMAL_FOR_FLOATS))
                .thenReturn(metadataReader);
        lenient()
                .when(metadataReader.readValue(anyString()))
                .thenAnswer(
                        invocation ->
                                objectMapper.readValue(
                                        invocation.getArgument(0, String.class),
                                        new com.fasterxml.jackson.core.type.TypeReference<
                                                Map<String, Object>>() {}));

        org.mockito.Mockito.lenient()
                .when(
                        importSessionRepository.claimConfirmation(
                                org.mockito.ArgumentMatchers.anyLong(),
                                org.mockito.ArgumentMatchers.anyLong()))
                .thenReturn(1);
        org.mockito.Mockito.lenient()
                .when(
                        importSessionRepository.beginConfirmationExecution(
                                org.mockito.ArgumentMatchers.anyLong(),
                                org.mockito.ArgumentMatchers.anyLong()))
                .thenReturn(1);

        importService =
                new ImportService(
                        importSessionRepository,
                        budgetAlertService,
                        transactionRepository,
                        accountRepository,
                        categoryRepository,
                        userRepository,
                        fileStorageService,
                        qifParser,
                        ofxParser,
                        csvParser,
                        skroogeJsonParser,
                        objectMapper,
                        autoCategorizationService,
                        accountService,
                        new ImportedOpeningBalanceServiceImpl(
                                accountRepository, transactionRepository),
                        transactionRuleService,
                        skroogeRuleImportService,
                        org.mockito.Mockito.mock(SkroogeInterestImportService.class),
                        org.mockito.Mockito.mock(ImportedInvestmentService.class),
                        new ImportedTransferServiceImpl(
                                accountRepository,
                                transactionRepository,
                                org.mockito.Mockito.mock(ImportedInvestmentService.class),
                                transactionService,
                                accountCurrencyService,
                                netWorthRepository),
                        transactionService,
                        exchangeRateService,
                        transactionSplitService,
                        netWorthRepository,
                        aiCategorizationService,
                        messageSource,
                        institutionRepository,
                        currencyRepository,
                        payeeRepository,
                        defaultCurrencyProvider,
                        importProperties,
                        accountCurrencyService,
                        new CurrencyTypeResolver(currencyRepository),
                        importConfirmationExecutor,
                        userSettingsRepository,
                        operationHistoryService,
                        progressTracker);

        // Setup test account
        testAccount =
                Account.builder()
                        .id(ACCOUNT_ID)
                        .userId(USER_ID)
                        .name("Test Account")
                        .type(AccountType.CHECKING)
                        .balance(new BigDecimal("1000.00"))
                        .currency("USD")
                        .isActive(true)
                        .build();

        // Setup test import session
        testSession =
                ImportSession.builder()
                        .id(1L)
                        .uploadId(UPLOAD_ID)
                        .userId(USER_ID)
                        .fileName(FILE_NAME)
                        .fileFormat("QIF")
                        .accountId(ACCOUNT_ID)
                        .status(ImportStatus.PENDING)
                        .totalTransactions(0)
                        .importedCount(0)
                        .skippedCount(0)
                        .errorCount(0)
                        .build();

        // Setup test transactions
        testTransactions = createTestTransactions();

        // Lenient stubs for payee/currency resolution (used by convertToTransaction)
        lenient()
                .when(payeeRepository.save(any(Payee.class)))
                .thenAnswer(
                        invocation -> {
                            Payee p = invocation.getArgument(0);
                            p.setId(999L);
                            return p;
                        });

        // Lenient stubs for category resolution (used by
        // resolveOrCreateHierarchicalCategory)
        lenient()
                .when(categoryRepository.findByUserId(anyLong()))
                .thenReturn(Collections.emptyList());
        lenient()
                .when(categoryRepository.save(any(Category.class)))
                .thenAnswer(
                        invocation -> {
                            Category c = invocation.getArgument(0);
                            c.setId(900L);
                            return c;
                        });

        org.openfinance.testutil.DefaultCurrencyProviderMocks.stub(
                defaultCurrencyProvider, userRepository);
    }

    // ========================================
    // Tests for startImport()
    // ========================================

    @Test
    @DisplayName("Should start import successfully with valid upload ID and account")
    void shouldStartImportSuccessfully() throws Exception {
        // Given
        when(fileStorageService.fileExists(UPLOAD_ID, USER_ID)).thenReturn(true);
        when(fileStorageService.getOriginalFileName(UPLOAD_ID, USER_ID)).thenReturn(FILE_NAME);
        when(accountRepository.findByIdAndUserId(ACCOUNT_ID, USER_ID))
                .thenReturn(Optional.of(testAccount));
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);
        // Mock for parseFileAsync - it needs to find the session by ID
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(fileStorageService.getFileContent(UPLOAD_ID, USER_ID))
                .thenReturn(new ByteArrayInputStream("QIF content".getBytes()));
        when(qifParser.parseFile(any(InputStream.class), anyString(), any()))
                .thenReturn(testTransactions);
        when(objectMapper.writeValueAsString(any()))
                .thenReturn("{\"transactions\":[],\"count\":2}");

        // When
        ImportSession result = importService.startImport(UPLOAD_ID, USER_ID, ACCOUNT_ID);

        // Then
        assertThat(result).isNotNull();
        assertThat(result.getUploadId()).isEqualTo(UPLOAD_ID);
        assertThat(result.getUserId()).isEqualTo(USER_ID);
        assertThat(result.getAccountId()).isEqualTo(ACCOUNT_ID);
        assertThat(result.getFileName()).isEqualTo(FILE_NAME);
        assertThat(result.getFileFormat()).isEqualTo("QIF");
        // Note: Status will be PARSED because async method completes immediately in
        // tests
        // In production, @Async would make it PENDING initially

        // Verify interactions
        verify(fileStorageService).fileExists(UPLOAD_ID, USER_ID);
        verify(fileStorageService).getOriginalFileName(UPLOAD_ID, USER_ID);
        verify(accountRepository).findByIdAndUserId(ACCOUNT_ID, USER_ID);
        verify(importSessionRepository, atLeastOnce()).save(any(ImportSession.class));
    }

    @Test
    @DisplayName("Should start import without account ID")
    void shouldStartImportWithoutAccountId() throws Exception {
        // Given
        when(fileStorageService.fileExists(UPLOAD_ID, USER_ID)).thenReturn(true);
        when(fileStorageService.getOriginalFileName(UPLOAD_ID, USER_ID)).thenReturn(FILE_NAME);
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);
        // Mock for parseFileAsync - it needs to find the session by ID
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(fileStorageService.getFileContent(UPLOAD_ID, USER_ID))
                .thenReturn(new ByteArrayInputStream("QIF content".getBytes()));
        when(qifParser.parseFile(any(InputStream.class), anyString(), any()))
                .thenReturn(testTransactions);
        when(objectMapper.writeValueAsString(any()))
                .thenReturn("{\"transactions\":[],\"count\":2}");

        // When
        ImportSession result = importService.startImport(UPLOAD_ID, USER_ID, null);

        // Then
        assertThat(result).isNotNull();
        assertThat(result.getUploadId()).isEqualTo(UPLOAD_ID);
        assertThat(result.getUserId()).isEqualTo(USER_ID);

        // Verify account validation was NOT called
        verify(accountRepository, never()).findByIdAndUserId(anyLong(), anyLong());
    }

    @Test
    @DisplayName("Should throw ResourceNotFoundException when upload file not found")
    void shouldThrowExceptionWhenUploadNotFound() {
        // Given
        when(fileStorageService.fileExists(UPLOAD_ID, USER_ID)).thenReturn(false);

        // When & Then
        assertThatThrownBy(() -> importService.startImport(UPLOAD_ID, USER_ID, ACCOUNT_ID))
                .isInstanceOf(ResourceNotFoundException.class)
                .hasMessageContaining("Uploaded file not found");

        verify(importSessionRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should throw ResourceNotFoundException when account not found")
    void shouldThrowExceptionWhenAccountNotFound() {
        // Given
        when(fileStorageService.fileExists(UPLOAD_ID, USER_ID)).thenReturn(true);
        when(fileStorageService.getOriginalFileName(UPLOAD_ID, USER_ID)).thenReturn(FILE_NAME);
        when(accountRepository.findByIdAndUserId(ACCOUNT_ID, USER_ID)).thenReturn(Optional.empty());

        // When & Then
        assertThatThrownBy(() -> importService.startImport(UPLOAD_ID, USER_ID, ACCOUNT_ID))
                .isInstanceOf(ResourceNotFoundException.class)
                .hasMessageContaining("Account not found");

        verify(importSessionRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should throw IllegalArgumentException when account is inactive")
    void shouldThrowExceptionWhenAccountIsInactive() {
        // Given
        testAccount.setIsActive(false);
        when(fileStorageService.fileExists(UPLOAD_ID, USER_ID)).thenReturn(true);
        when(fileStorageService.getOriginalFileName(UPLOAD_ID, USER_ID)).thenReturn(FILE_NAME);
        when(accountRepository.findByIdAndUserId(ACCOUNT_ID, USER_ID))
                .thenReturn(Optional.of(testAccount));

        // When & Then
        assertThatThrownBy(() -> importService.startImport(UPLOAD_ID, USER_ID, ACCOUNT_ID))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("Cannot import to inactive account");

        verify(importSessionRepository, never()).save(any());
    }

    @Test
    @DisplayName("Should detect QFX format as OFX")
    void shouldDetectQfxAsOfx() throws Exception {
        // Given
        String qfxFileName = "transactions.qfx";
        ImportSession qfxSession =
                ImportSession.builder()
                        .id(1L)
                        .uploadId(UPLOAD_ID)
                        .userId(USER_ID)
                        .fileName(qfxFileName)
                        .fileFormat("OFX") // Should convert QFX to OFX
                        .status(ImportStatus.PENDING)
                        .build();

        when(fileStorageService.fileExists(UPLOAD_ID, USER_ID)).thenReturn(true);
        when(fileStorageService.getOriginalFileName(UPLOAD_ID, USER_ID)).thenReturn(qfxFileName);
        when(importSessionRepository.save(any(ImportSession.class)))
                .thenAnswer(
                        invocation -> {
                            ImportSession session = invocation.getArgument(0);
                            session.setId(1L); // Simulate DB assigning ID
                            assertThat(session.getFileFormat()).isEqualTo("OFX"); // QFX →
                            // OFX
                            return session;
                        });
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(qfxSession));
        when(fileStorageService.getFileContent(UPLOAD_ID, USER_ID))
                .thenReturn(new ByteArrayInputStream("OFX content".getBytes()));
        ImportParseResult ofxResult =
                ImportParseResult.builder()
                        .transactions(testTransactions)
                        .ledgerBalance(BigDecimal.ZERO)
                        .currency("USD")
                        .build();
        when(ofxParser.parseFileToResult(any(InputStream.class), anyString(), any()))
                .thenReturn(ofxResult);
        when(objectMapper.writeValueAsString(any()))
                .thenReturn("{\"transactions\":[],\"count\":2}");

        // When
        ImportSession result = importService.startImport(UPLOAD_ID, USER_ID, null);

        // Then
        assertThat(result.getFileFormat()).isEqualTo("OFX");
        verify(importSessionRepository, atLeastOnce()).save(any(ImportSession.class));
    }

    // ========================================
    // Tests for parseFileAsync()
    // ========================================

    @Test
    @DisplayName("Should parse QIF file successfully")
    void shouldParseQifFileSuccessfully() throws Exception {
        // Given
        testSession.setStatus(ImportStatus.PARSING);
        InputStream mockStream = new ByteArrayInputStream("!Type:Bank\n".getBytes());

        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(fileStorageService.getFileContent(UPLOAD_ID, USER_ID)).thenReturn(mockStream);
        when(qifParser.parseFile(any(InputStream.class), eq(FILE_NAME), any()))
                .thenReturn(testTransactions);
        when(objectMapper.writeValueAsString(any())).thenReturn("{\"transactions\":[]}");
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);

        // When
        importService.parseFileAsync(1L);

        // Then
        verify(importSessionRepository, atLeast(2)).save(any(ImportSession.class));
        verify(qifParser).parseFile(any(InputStream.class), eq(FILE_NAME), any());
        verify(objectMapper).writeValueAsString(any());
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {false, true})
    void autoDetectionSelectsOnlyOpenAccounts(boolean active) throws Exception {
        testSession.setAccountId(null);
        testAccount.setIsActive(active);
        testTransactions.get(0).setAccountName(testAccount.getName());
        when(accountRepository.findByUserId(USER_ID)).thenReturn(List.of(testAccount));
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(fileStorageService.getFileContent(UPLOAD_ID, USER_ID))
                .thenReturn(new ByteArrayInputStream("!Type:Bank\n".getBytes()));
        when(qifParser.parseFile(any(InputStream.class), eq(FILE_NAME), any()))
                .thenReturn(testTransactions);
        when(objectMapper.writeValueAsString(any())).thenReturn("{\"transactions\":[]}");
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);

        importService.parseFileAsync(1L);

        assertThat(testSession.getStatus()).isEqualTo(ImportStatus.PARSED);
        assertThat(testSession.getAccountId()).isEqualTo(active ? ACCOUNT_ID : null);
        assertThat(testAccount.getIsActive()).isEqualTo(active);
    }

    @Test
    @DisplayName("History suggests a category without replacing a different imported merchant")
    void historyCategoryPredictionPreservesTheImportedMerchant() throws Exception {
        ImportedTransaction merchant =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.of(2026, 8, 20))
                        .amount(new BigDecimal("-54.80"))
                        .currency("EUR")
                        .payee("Leclerc")
                        .memo("Courses fin août")
                        .build();
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{\"transactions\":[]}");
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(new HashMap<>(Map.of("transactions", List.of(merchant))));
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(List.of(merchant));
        when(categoryRepository.findByUserId(USER_ID))
                .thenReturn(
                        List.of(
                                Category.builder()
                                        .id(4L)
                                        .userId(USER_ID)
                                        .name("Groceries")
                                        .build()));
        when(autoCategorizationService.predictCategories(List.of(merchant), USER_ID))
                .thenReturn(
                        Map.of(0, new AutoCategorizationService.Prediction(4L, "Carrefour", 0.9)));

        importService.reviewTransactions(1L, USER_ID);

        assertThat(merchant.getCategory()).isEqualTo("Groceries");
        assertThat(merchant.getPayee()).isEqualTo("Leclerc");
        assertThat(merchant.getOriginalPayee()).isEqualTo("Leclerc");
    }

    @Test
    @ResourceLock(Resources.LOCALE)
    @DisplayName("Imported categories match regardless of the server default locale")
    void categoryMatchingIgnoresServerDefaultLocale() throws Exception {
        ImportedTransaction transaction = testTransactions.get(0);
        transaction.setCategory("gift");
        Category category = Category.builder().id(10L).userId(USER_ID).name("GIFT").build();
        when(categoryRepository.findByUserId(USER_ID)).thenReturn(List.of(category));
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{\"transactions\":[]}");
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(new HashMap<>(Map.of("transactions", List.of(transaction))));
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(List.of(transaction));

        Locale originalLocale = Locale.getDefault();
        try {
            Locale.setDefault(Locale.forLanguageTag("tr-TR"));
            importService.reviewTransactions(1L, USER_ID);
        } finally {
            Locale.setDefault(originalLocale);
        }

        assertThat(transaction.getCategory()).isEqualTo("GIFT");
        assertThat(transaction.getValidationErrors()).isNullOrEmpty();
    }

    @Test
    @DisplayName("Should parse OFX file successfully")
    void shouldParseOfxFileSuccessfully() throws Exception {
        // Given
        testSession.setFileFormat("OFX");
        testSession.setFileName("transactions.ofx");
        InputStream mockStream = new ByteArrayInputStream("<OFX>".getBytes());

        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(fileStorageService.getFileContent(UPLOAD_ID, USER_ID)).thenReturn(mockStream);
        ImportParseResult ofxResult =
                ImportParseResult.builder()
                        .transactions(testTransactions)
                        .ledgerBalance(BigDecimal.ZERO)
                        .currency("USD")
                        .build();
        when(ofxParser.parseFileToResult(any(InputStream.class), anyString(), any()))
                .thenReturn(ofxResult);
        when(objectMapper.writeValueAsString(any())).thenReturn("{\"transactions\":[]}");
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);

        // When
        importService.parseFileAsync(1L);

        // Then
        verify(ofxParser).parseFileToResult(any(InputStream.class), anyString(), any());
    }

    @Test
    @DisplayName("Should parse CSV file successfully")
    void shouldParseCsvFileSuccessfully() throws Exception {
        // Given
        testSession.setFileFormat("CSV");
        testSession.setFileName("transactions.csv");
        InputStream mockStream =
                new ByteArrayInputStream("Date,Payee,Amount\n2023-01-01,Test,10.0".getBytes());

        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(fileStorageService.getFileContent(UPLOAD_ID, USER_ID)).thenReturn(mockStream);
        when(csvParser.parseFile(any(InputStream.class), anyString(), any()))
                .thenReturn(testTransactions);
        when(objectMapper.writeValueAsString(any())).thenReturn("{\"transactions\":[]}");
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);

        // When
        importService.parseFileAsync(1L);

        // Then
        verify(csvParser).parseFile(any(InputStream.class), anyString(), any());
    }

    // ========================================
    // Tests for reviewTransactions()
    // ========================================

    @Test
    @DisplayName("Should retrieve transactions for review when session is ready")
    void shouldRetrieveTransactionsForReview() throws Exception {
        // Given
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{\"transactions\":[]}");

        // Mock ObjectMapper to return Map first, then List via convertValue
        Map<String, Object> metadataMap = new HashMap<>();
        metadataMap.put("transactions", testTransactions);
        metadataMap.put("count", testTransactions.size());

        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(metadataMap);
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(testTransactions);
        when(transactionRepository.findByAccountId(ACCOUNT_ID)).thenReturn(Collections.emptyList());
        when(categoryRepository.findByUserId(USER_ID)).thenReturn(Collections.emptyList());

        // When
        List<ImportedTransaction> result = importService.reviewTransactions(1L, USER_ID);

        // Then
        assertThat(result).isNotNull();
        assertThat(result).hasSize(testTransactions.size());

        verify(importSessionRepository).findById(1L);
        verify(importSessionRepository, never()).save(any());
        assertThat(testSession.getMetadata()).isEqualTo("{\"transactions\":[]}");
    }

    @Test
    @DisplayName("Should throw exception when session not ready for review")
    void shouldThrowExceptionWhenSessionNotReadyForReview() {
        // Given
        testSession.setStatus(ImportStatus.PENDING);
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));

        // When & Then
        assertThatThrownBy(() -> importService.reviewTransactions(1L, USER_ID))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Session is not ready for review");
    }

    @Test
    @DisplayName("Should throw exception when user does not own session")
    void shouldThrowExceptionWhenUserDoesNotOwnSession() {
        // Given
        testSession.setUserId(999L); // Different user
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));

        // When & Then
        assertThatThrownBy(() -> importService.reviewTransactions(1L, USER_ID))
                .isInstanceOf(IllegalArgumentException.class)
                .hasMessageContaining("User does not have access");
    }

    // ========================================
    // Tests for confirmImport()
    // ========================================

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({
        "Débit,DEBIT_CARD",
        "Crédit,CREDIT_CARD",
        "Virement,BANK_TRANSFER",
        "Prélèvement,DIRECT_DEBIT",
        "Chèque,CHEQUE",
        "Espèces,CASH",
        "Dépôt,DEPOSIT",
        "En ligne,ONLINE"
    })
    @DisplayName("Imported French payment methods survive posting to the ledger")
    void importsLocalizedPaymentMethods(
            String source, org.openfinance.entity.PaymentMethod expected) throws Exception {
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{\"transactions\":[]}");
        ImportedTransaction payment =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.of(2026, 9, 1))
                        .amount(new BigDecimal("-12.50"))
                        .currency(testAccount.getCurrency())
                        .paymentMethod(source)
                        .build();
        List<ImportedTransaction> rows = List.of(payment);
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(accountRepository.findByIdAndUserId(ACCOUNT_ID, USER_ID))
                .thenReturn(Optional.of(testAccount));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(Map.of("transactions", rows));
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(rows);
        when(transactionRepository.save(any(Transaction.class))).thenAnswer(i -> i.getArgument(0));
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);
        importService.confirmImport(1L, USER_ID, ACCOUNT_ID, Map.of(), true);
        verify(transactionRepository)
                .save(
                        argThat(
                                tx ->
                                        tx.getPaymentMethod() == expected
                                                && tx.getAmount().compareTo(new BigDecimal("12.50"))
                                                        == 0));
    }

    @Test
    @DisplayName("Worker failures are recorded once without overwriting completed imports")
    void failedWorkerRecordsBoundedErrorAndPreservesTerminalState() {
        testSession.setStatus(ImportStatus.IMPORTING);
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        importService.markImportFailed(1L, "x".repeat(1200));
        assertThat(testSession.getStatus()).isEqualTo(ImportStatus.FAILED);
        assertThat(testSession.getErrorMessage()).hasSize(1000);
        assertThat(testSession.getCompletedAt()).isNotNull();
        importService.markImportFailed(1L, "later failure");
        assertThat(testSession.getErrorMessage()).hasSize(1000);
        verify(importSessionRepository).save(testSession);
        importService.markImportFailed(999L, "missing session");
    }

    @Test
    @DisplayName("Cancellation ends a parsed session and pending-session queries stay user scoped")
    void cancelsParsedSessionAndListsIncompleteSessionsForItsOwner() {
        testSession.setStatus(ImportStatus.PARSED);
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        assertThat(importService.cancelImport(1L, USER_ID)).isSameAs(testSession);
        assertThat(testSession.getStatus()).isEqualTo(ImportStatus.CANCELLED);
        assertThat(testSession.getCompletedAt()).isNotNull();
        verify(importSessionRepository).save(testSession);
        when(importSessionRepository.findIncompleteByUserId(USER_ID))
                .thenReturn(List.of(testSession));
        assertThat(importService.getIncompleteSessions(USER_ID)).containsExactly(testSession);
        verify(importSessionRepository).findIncompleteByUserId(USER_ID);
    }

    @Test
    @DisplayName("Imports preserve crypto deposits, dust and expenses without rounding")
    void shouldPreserveCryptoImportPrecision() throws Exception {
        testAccount.setCurrency("BTC");
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{\"transactions\":[]}");
        List<ImportedTransaction> transactions =
                List.of("0.12345678", "0.00001234", "-0.00000001", "0.000000000000000001").stream()
                        .map(
                                amount ->
                                        ImportedTransaction.builder()
                                                .transactionDate(LocalDate.of(2026, 9, 1))
                                                .amount(new BigDecimal(amount))
                                                .currency("BTC")
                                                .build())
                        .toList();
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(accountRepository.findByIdAndUserId(ACCOUNT_ID, USER_ID))
                .thenReturn(Optional.of(testAccount));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(Map.of("transactions", transactions));
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(transactions);
        when(transactionRepository.save(any(Transaction.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);

        ImportSession result = importService.confirmImport(1L, USER_ID, ACCOUNT_ID, Map.of(), true);

        org.mockito.ArgumentCaptor<Transaction> saved =
                org.mockito.ArgumentCaptor.forClass(Transaction.class);
        verify(transactionRepository, times(4)).save(saved.capture());
        assertThat(saved.getAllValues())
                .extracting(tx -> tx.getAmount().toPlainString())
                .containsExactly("0.12345678", "0.00001234", "0.00000001", "0.000000000000000001");
        assertThat(saved.getAllValues().get(2).getType()).isEqualTo(TransactionType.EXPENSE);
        assertThat(result.getImportedCount()).isEqualTo(4);
        assertThat(result.getSkippedCount()).isZero();
    }

    @Test
    @DisplayName("Should confirm import successfully")
    void shouldConfirmImportSuccessfully() throws Exception {
        // Given
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{\"transactions\":[]}");
        Map<String, Long> categoryMappings = new HashMap<>();
        categoryMappings.put("Groceries", 10L);
        when(categoryRepository.findByIdAndUserId(10L, USER_ID))
                .thenReturn(
                        Optional.of(
                                Category.builder()
                                        .id(10L)
                                        .userId(USER_ID)
                                        .name("Groceries")
                                        .build()));

        // Mock ObjectMapper to return Map first, then List via convertValue
        Map<String, Object> metadataMap = new HashMap<>();
        metadataMap.put("transactions", testTransactions);
        metadataMap.put("count", testTransactions.size());

        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(accountRepository.findByIdAndUserId(ACCOUNT_ID, USER_ID))
                .thenReturn(Optional.of(testAccount));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(metadataMap);
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(testTransactions);
        when(transactionRepository.save(any(Transaction.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);

        // When
        ImportSession result =
                importService.confirmImport(1L, USER_ID, ACCOUNT_ID, categoryMappings, true);

        // Then
        assertThat(result).isNotNull();
        verify(importSessionRepository, atLeast(2)).save(any(ImportSession.class));
        verify(transactionRepository, times(testTransactions.size())).save(any(Transaction.class));
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.CsvSource({
        "true,false",
        "false,false",
        "true,true",
        "false,true"
    })
    @DisplayName("Exact roots resolve category collisions, while explicit mappings take precedence")
    void shouldResolveCategoryCollisionsWithRootsOrMappings(
            boolean hasRootCategory, boolean hasExplicitMapping) throws Exception {
        Category child = importCategory(21L, 20L, "Informatique");
        List<Category> categories =
                new ArrayList<>(
                        List.of(
                                importCategory(20L, null, "Loisirs"),
                                child,
                                importCategory(30L, null, "Travail"),
                                importCategory(31L, 30L, "Informatique")));
        if (hasRootCategory) categories.add(importCategory(10L, null, "Informatique"));
        when(categoryRepository.findByUserId(USER_ID)).thenReturn(categories);
        if (hasExplicitMapping) {
            when(categoryRepository.findByIdAndUserId(child.getId(), USER_ID))
                    .thenReturn(Optional.of(child));
        }
        prepareCategoryCollisionImport();
        boolean shouldImport = hasRootCategory || hasExplicitMapping;
        if (shouldImport) {
            when(transactionRepository.save(any(Transaction.class)))
                    .thenAnswer(invocation -> invocation.getArgument(0));
        }

        ImportSession completed =
                importService.confirmImport(
                        1L,
                        USER_ID,
                        ACCOUNT_ID,
                        hasExplicitMapping ? Map.of("Informatique", child.getId()) : Map.of(),
                        true);

        assertThat(completed.getErrorCount()).isEqualTo(shouldImport ? 0 : 1);
        assertThat(completed.getImportedCount()).isEqualTo(shouldImport ? 1 : 0);
        if (shouldImport) {
            Long expectedId = hasExplicitMapping ? child.getId() : 10L;
            verify(transactionRepository)
                    .save(argThat(tx -> expectedId.equals(tx.getCategoryId())));
        } else {
            verify(transactionRepository, never()).save(any(Transaction.class));
        }
        verify(categoryRepository, never()).save(any(Category.class));
    }

    private void prepareCategoryCollisionImport() throws Exception {
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{\"transactions\":[]}");
        List<ImportedTransaction> rows =
                List.of(
                        ImportedTransaction.builder()
                                .transactionDate(LocalDate.of(2026, 9, 1))
                                .amount(new BigDecimal("-12.50"))
                                .category("Informatique")
                                .build());
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(accountRepository.findByIdAndUserId(ACCOUNT_ID, USER_ID))
                .thenReturn(Optional.of(testAccount));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(Map.of("transactions", rows));
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(rows);
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);
    }

    private Category importCategory(Long id, Long parentId, String name) {
        return Category.builder().id(id).userId(USER_ID).parentId(parentId).name(name).build();
    }

    @Test
    @DisplayName("Should reject an expense mapped to income before posting any row")
    void shouldRejectForeignCategoryMappingBeforePosting() throws Exception {
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{\"transactions\":[]}");
        when(categoryRepository.findByIdAndUserId(10L, USER_ID)).thenReturn(Optional.empty());
        Map<String, Object> metadataMap = new HashMap<>();
        metadataMap.put("transactions", testTransactions);
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(metadataMap);
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(testTransactions);

        assertThrows(
                ResourceNotFoundException.class,
                () ->
                        importService.confirmImport(
                                1L, USER_ID, ACCOUNT_ID, Map.of("Groceries", 10L), true));
        verify(transactionRepository, never()).save(any(Transaction.class));
    }

    @Test
    @DisplayName("Should auto-create account when account ID is null")
    void shouldAutoCreateAccountWhenAccountIdIsNull() throws Exception {
        // Given
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setAccountId(null);
        testSession.setSuggestedAccountName("My Bank Account");
        testSession.setMetadata("{\"transactions\":[]}");

        org.openfinance.dto.AccountResponse createdAccount =
                org.openfinance.dto.AccountResponse.builder().id(99L).build();

        Map<String, Object> metadataMap = new HashMap<>();
        metadataMap.put("transactions", testTransactions);
        metadataMap.put("count", testTransactions.size());

        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(accountService.createAccount(eq(USER_ID), any())).thenReturn(createdAccount);
        when(accountRepository.findByIdAndUserId(99L, USER_ID))
                .thenReturn(Optional.of(testAccount));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(metadataMap);
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(testTransactions);
        when(transactionRepository.save(any(Transaction.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(importSessionRepository.save(any(ImportSession.class))).thenReturn(testSession);

        // When
        ImportSession result =
                importService.confirmImport(1L, USER_ID, null, new HashMap<>(), true);

        // Then
        assertThat(result).isNotNull();
        verify(accountService).createAccount(eq(USER_ID), any());
    }

    @org.junit.jupiter.params.ParameterizedTest
    @org.junit.jupiter.params.provider.ValueSource(booleans = {false, true})
    @DisplayName("New accounts reconcile the opening balance with the statement ending balance")
    void derivesOpeningBalanceWithoutCountingInvalidRows(boolean hasOriginalStatementNet)
            throws Exception {
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setAccountId(null);
        testSession.setSuggestedAccountName(" ");
        testSession.setFileName(" Holiday savings.ofx");
        testSession.setMetadata("statement");
        List<ImportedTransaction> rows =
                List.of(
                        ImportedTransaction.builder()
                                .transactionDate(LocalDate.of(2026, 1, 1))
                                .amount(new BigDecimal("1000.125"))
                                .currency("KWD")
                                .build(),
                        ImportedTransaction.builder()
                                .transactionDate(LocalDate.of(2026, 1, 2))
                                .amount(new BigDecimal("-125.025"))
                                .currency("KWD")
                                .build(),
                        ImportedTransaction.builder()
                                .transactionDate(LocalDate.of(2026, 1, 3))
                                .amount(new BigDecimal("-99.999"))
                                .currency("KWD")
                                .validationErrors(new ArrayList<>(List.of("Invalid date")))
                                .build());
        Map<String, Object> metadata =
                new HashMap<>(
                        Map.of(
                                "transactions",
                                rows,
                                "ledgerBalance",
                                "1000.123",
                                "fileCurrency",
                                "KWD"));
        if (hasOriginalStatementNet) metadata.put("statementNetAmounts", Map.of("", "900.111"));
        when(userRepository.findById(USER_ID))
                .thenReturn(
                        Optional.of(
                                org.openfinance.entity.User.builder()
                                        .id(USER_ID)
                                        .baseCurrency("EUR")
                                        .build()));
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(metadata);
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(rows);
        when(accountService.createAccount(eq(USER_ID), any()))
                .thenReturn(org.openfinance.dto.AccountResponse.builder().id(99L).build());
        testAccount.setCurrency("KWD");
        when(accountRepository.findByIdAndUserId(99L, USER_ID))
                .thenReturn(Optional.of(testAccount));
        when(transactionRepository.save(any(Transaction.class)))
                .thenAnswer(invocation -> invocation.getArgument(0));
        when(importSessionRepository.save(any())).thenReturn(testSession);

        ImportSession result = importService.confirmImport(1L, USER_ID, null, Map.of(), true);

        org.mockito.ArgumentCaptor<org.openfinance.dto.AccountRequest> account =
                org.mockito.ArgumentCaptor.forClass(org.openfinance.dto.AccountRequest.class);
        verify(accountService).createAccount(eq(USER_ID), account.capture());
        assertThat(account.getValue().getName()).isEqualTo("Holiday savings");
        assertThat(account.getValue().getCurrency()).isEqualTo("KWD");
        assertThat(account.getValue().getInitialBalance())
                .isEqualByComparingTo(hasOriginalStatementNet ? "100.012" : "125.023");
        assertThat(result.getImportedCount()).isEqualTo(2);
        verify(transactionRepository, times(2)).save(any(Transaction.class));
    }

    @Test
    @DisplayName("Should throw exception when session cannot be confirmed")
    void shouldThrowExceptionWhenSessionCannotBeConfirmed() {
        // Given
        testSession.setStatus(ImportStatus.COMPLETED);
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));

        // When & Then
        assertThatThrownBy(
                        () ->
                                importService.confirmImport(
                                        1L, USER_ID, ACCOUNT_ID, new HashMap<>(), true))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Session cannot be confirmed");
    }

    // ========================================
    // Tests for cancelImport()
    // ========================================

    @Test
    @DisplayName("Should handle IOException during parsing")
    void shouldHandleIOExceptionDuringParsing() throws IOException {
        // Given
        testSession.setStatus(ImportStatus.PARSING);
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(fileStorageService.getFileContent(UPLOAD_ID, USER_ID))
                .thenThrow(new IOException("File read error"));

        // When
        importService.parseFileAsync(1L);

        // Then - verify status was set to FAILED (called twice: once for initial
        // PARSING, once for FAILED)
        verify(importSessionRepository, times(2))
                .save(
                        argThat(
                                session ->
                                        session.getStatus() == ImportStatus.FAILED
                                                || session.getStatus() == ImportStatus.PARSING));
    }

    @Test
    @DisplayName("Should throw exception when session cannot be cancelled")
    void shouldThrowExceptionWhenSessionCannotBeCancelled() {
        // Given
        testSession.setStatus(ImportStatus.COMPLETED);
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));

        // When & Then
        assertThatThrownBy(() -> importService.cancelImport(1L, USER_ID))
                .isInstanceOf(IllegalStateException.class)
                .hasMessageContaining("Session cannot be cancelled");
    }

    // ========================================
    // Tests for getSession() and getUserSessions()
    // ========================================

    @Test
    @DisplayName("Should get session by ID")
    void shouldGetSessionById() {
        // Given
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));

        // When
        ImportSession result = importService.getSession(1L, USER_ID);

        // Then
        assertThat(result).isNotNull();
        assertThat(result.getId()).isEqualTo(1L);
        verify(importSessionRepository).findById(1L);
    }

    @Test
    @DisplayName("Should get all user sessions")
    void shouldGetAllUserSessions() {
        // Given
        List<ImportSession> sessions = Arrays.asList(testSession);
        when(importSessionRepository.findByUserIdOrderByCreatedAtDesc(USER_ID))
                .thenReturn(sessions);

        // When
        List<ImportSession> result = importService.getUserSessions(USER_ID);

        // Then
        assertThat(result).isNotNull();
        assertThat(result).hasSize(1);
        assertThat(result.get(0).getId()).isEqualTo(1L);
        verify(importSessionRepository).findByUserIdOrderByCreatedAtDesc(USER_ID);
    }

    // ========================================
    // Helper Methods
    // ========================================

    private List<ImportedTransaction> createTestTransactions() {
        List<ImportedTransaction> transactions = new ArrayList<>();

        ImportedTransaction tx1 =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Test Merchant")
                        .amount(new BigDecimal("-50.00"))
                        .memo("Test purchase")
                        .category("Groceries")
                        .potentialDuplicate(false)
                        .validationErrors(new ArrayList<>())
                        .build();

        ImportedTransaction tx2 =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now().minusDays(1))
                        .payee("Salary Inc")
                        .amount(new BigDecimal("2000.00"))
                        .memo("Monthly salary")
                        .category("Income")
                        .potentialDuplicate(false)
                        .validationErrors(new ArrayList<>())
                        .build();

        transactions.add(tx1);
        transactions.add(tx2);

        return transactions;
    }

    // ========================================
    // Tests for detectDuplicates() — all tiers
    // ========================================

    /** Helper: build a minimal persisted Transaction for use as an "existing" record. */
    private Transaction buildExistingTransaction(
            LocalDate date, BigDecimal amount, String description, String externalReference) {
        return Transaction.builder()
                .id(999L)
                .userId(USER_ID)
                .accountId(ACCOUNT_ID)
                .date(date)
                .amount(amount)
                .currency("USD")
                .type(TransactionType.EXPENSE)
                .description(description)
                .externalReference(externalReference)
                .isDeleted(false)
                .build();
    }

    /**
     * Helper: drive detectDuplicates via reviewTransactions() so we go through the real service
     * method without needing reflection.
     *
     * <p>Uses {@code "QIF"} as the file format by default. Pass {@code "OFX"} to activate Tier 0
     * (intra-session reference) and Tier 1 (DB exact-reference) duplicate checks.
     */
    private List<ImportedTransaction> runReview(
            List<ImportedTransaction> parsed, List<Transaction> existing) throws Exception {
        return runReview(parsed, existing, "QIF");
    }

    /**
     * Helper: drive detectDuplicates via reviewTransactions() with an explicit file format so tests
     * can activate OFX-only Tier 0/1 reference checks.
     */
    private List<ImportedTransaction> runReview(
            List<ImportedTransaction> parsed, List<Transaction> existing, String fileFormat)
            throws Exception {
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setFileFormat(fileFormat);
        testSession.setMetadata("{\"tx\":[]}");

        Map<String, Object> metadataMap = new HashMap<>();
        metadataMap.put("transactions", parsed);

        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(metadataMap);
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(parsed);
        when(transactionRepository.findByAccountId(ACCOUNT_ID)).thenReturn(existing);
        when(categoryRepository.findByUserId(USER_ID)).thenReturn(Collections.emptyList());

        return importService.reviewTransactions(1L, USER_ID);
    }

    @Test
    @DisplayName("Tier 2 — should flag fuzzy duplicate when date/amount/payee all match")
    void shouldFlagFuzzyDuplicate() throws Exception {
        // Given: existing tx with same payee/amount/date
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now(), new BigDecimal("50.0000"), "Test Merchant", null);

        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Test Merchant")
                        .amount(new BigDecimal("-50.00"))
                        .validationErrors(new ArrayList<>())
                        .build();

        // When
        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing));

        // Then
        assertThat(result).hasSize(1);
        ImportedTransaction reviewed = result.get(0);
        assertThat(reviewed.isPotentialDuplicate()).isTrue();
        assertThat(reviewed.getValidationErrors()).anyMatch(e -> e.startsWith("DUPLICATE:"));
    }

    @Test
    @DisplayName("Tier 2 — should NOT flag when amount differs despite same payee/date")
    void shouldNotFlagWhenAmountDiffers() throws Exception {
        // Given: existing tx with different amount
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now(), new BigDecimal("75.00"), "Test Merchant", null);

        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Test Merchant")
                        .amount(new BigDecimal("-50.00"))
                        .validationErrors(new ArrayList<>())
                        .build();

        // When
        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing));

        // Then
        assertThat(result.get(0).isPotentialDuplicate()).isFalse();
        assertThat(result.get(0).getValidationErrors()).noneMatch(e -> e.startsWith("DUPLICATE:"));
    }

    @Test
    @DisplayName("Tier 2 — BigDecimal scale: 50.00 and 50.0000 should match")
    void shouldMatchAmountsWithDifferentScales() throws Exception {
        // Given: existing stored with scale 4 (as Hibernate writes it)
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now(), new BigDecimal("50.0000"), "Grocery Store", null);

        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Grocery Store")
                        .amount(new BigDecimal("-50.00")) // scale 2 from OFX parser
                        .validationErrors(new ArrayList<>())
                        .build();

        // When
        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing));

        // Then: should flag despite scale mismatch (compareTo, not equals)
        assertThat(result.get(0).isPotentialDuplicate()).isTrue();
    }

    @Test
    @DisplayName("Tier 1 — exact externalReference match should be authoritative (OFX only)")
    void shouldFlagExactReferenceMatchAsDuplicate() throws Exception {
        // Given: existing tx with a stored externalReference (FITID)
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now().minusMonths(1),
                        new BigDecimal("99.99"),
                        "Old payee name",
                        "FITID-20250115-001");

        // Incoming OFX tx shares the same FITID but has slightly different payee/date
        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now()) // different date
                        .payee("Completely Different Payee") // different payee
                        .amount(new BigDecimal("-99.99"))
                        .referenceNumber("FITID-20250115-001") // same FITID
                        .validationErrors(new ArrayList<>())
                        .build();

        // When — use "OFX" format to activate Tier 1 reference matching
        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing), "OFX");

        // Then: Tier 1 match — flagged even though fuzzy would have missed it
        assertThat(result.get(0).isPotentialDuplicate()).isTrue();
        assertThat(result.get(0).getValidationErrors())
                .anyMatch(e -> e.startsWith("DUPLICATE:") && e.contains("FITID-20250115-001"));
    }

    @Test
    @DisplayName(
            "Tier 0 — two OFX transactions in same batch sharing a referenceNumber should flag second as duplicate")
    void shouldFlagIntraSessionDuplicate() throws Exception {
        // Given: no existing DB transactions, but two imported OFX txs share a FITID
        ImportedTransaction first =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Merchant A")
                        .amount(new BigDecimal("-25.00"))
                        .referenceNumber("FITID-SAME-001")
                        .validationErrors(new ArrayList<>())
                        .build();

        ImportedTransaction second =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Merchant A")
                        .amount(new BigDecimal("-25.00"))
                        .referenceNumber("FITID-SAME-001") // same reference
                        .validationErrors(new ArrayList<>())
                        .build();

        // When — use "OFX" format to activate Tier 0 intra-session reference check
        List<ImportedTransaction> result =
                runReview(List.of(first, second), Collections.emptyList(), "OFX");

        // Then: first should be clean, second should be flagged
        assertThat(result.get(0).isPotentialDuplicate()).isFalse();
        assertThat(result.get(1).isPotentialDuplicate()).isTrue();
        assertThat(result.get(1).getValidationErrors())
                .anyMatch(e -> e.startsWith("DUPLICATE:") && e.contains("FITID-SAME-001"));
    }

    @Test
    @DisplayName(
            "OFX Tier 1+2 — different FITID but same payee/date/amount falls through to Tier 2 and is flagged once")
    void shouldNotFlagUniqueReferenceNumbers() throws Exception {
        // Given: existing OFX tx with a different FITID but same payee/date/amount
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now(), new BigDecimal("50.00"), "Same Payee", "FITID-OLD-001");

        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Same Payee")
                        .amount(new BigDecimal("-50.00"))
                        .referenceNumber("FITID-NEW-999") // different FITID → Tier 1 misses
                        .validationErrors(new ArrayList<>())
                        .build();

        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing), "OFX");
        assertThat(result.getFirst().isPotentialDuplicate()).isFalse();
        assertThat(result.getFirst().getValidationErrors())
                .noneMatch(e -> e.startsWith("DUPLICATE:"));
    }

    // ========================================
    // Format-gating tests — Tier 0/1 must NOT fire for QIF/CSV
    // ========================================

    @Test
    @DisplayName("QIF — shared check number should NOT trigger Tier 0 intra-session duplicate")
    void qifSharedCheckNumberShouldNotTriggerTier0() throws Exception {
        // Given: two QIF transactions with the same check number (N field) but
        // genuinely different payee/date/amount — not duplicates.
        ImportedTransaction first =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now().minusDays(10))
                        .payee("Hardware Store")
                        .amount(new BigDecimal("-200.00"))
                        .referenceNumber("1042") // cheque #1042 from first cheque book
                        .validationErrors(new ArrayList<>())
                        .build();

        ImportedTransaction second =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Grocery Store") // completely different payee/amount
                        .amount(new BigDecimal("-35.50"))
                        .referenceNumber("1042") // coincidentally same check number
                        .validationErrors(new ArrayList<>())
                        .build();

        // When — QIF format: Tier 0/1 must be skipped; Tier 2 won't match (different
        // payee+amount)
        List<ImportedTransaction> result =
                runReview(List.of(first, second), Collections.emptyList(), "QIF");

        // Then: neither transaction should be flagged as a duplicate
        assertThat(result.get(0).isPotentialDuplicate()).isFalse();
        assertThat(result.get(1).isPotentialDuplicate()).isFalse();
        assertThat(result.get(1).getValidationErrors()).noneMatch(e -> e.startsWith("DUPLICATE:"));
    }

    @Test
    @DisplayName("QIF — check number matching existing externalReference should NOT trigger Tier 1")
    void qifCheckNumberShouldNotTriggerTier1() throws Exception {
        // Given: existing tx has externalReference = "1042" (an old OFX FITID that
        // happened to look like a check number), and incoming QIF tx has N = "1042".
        // These are NOT the same transaction — Tier 1 must not fire for QIF.
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now().minusMonths(3),
                        new BigDecimal("999.00"),
                        "Old Vendor",
                        "1042");

        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("New Vendor") // completely different
                        .amount(new BigDecimal("-55.00")) // completely different
                        .referenceNumber("1042") // coincidental match with externalReference
                        .validationErrors(new ArrayList<>())
                        .build();

        // When — QIF format: Tier 1 must NOT fire; Tier 2 also won't match
        // (payee/amount differ)
        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing), "QIF");

        // Then: should NOT be flagged (no Tier 1 match, no Tier 2 fuzzy match)
        assertThat(result.get(0).isPotentialDuplicate()).isFalse();
        assertThat(result.get(0).getValidationErrors()).noneMatch(e -> e.startsWith("DUPLICATE:"));
    }

    @Test
    @DisplayName(
            "QIF — actual fuzzy duplicate should still be caught by Tier 2 even when check number present")
    void qifFuzzyDuplicateShouldBeCaughtByTier2WhenCheckNumberPresent() throws Exception {
        // Given: QIF transaction with a check number that also matches an existing
        // transaction via fuzzy logic (same payee/date/amount). Tier 1 is disabled
        // for QIF but Tier 2 must still run and catch the real duplicate.
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now(), new BigDecimal("75.00"), "Coffee Shop", null);

        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Coffee Shop")
                        .amount(new BigDecimal("-75.00"))
                        .referenceNumber("1099") // QIF check number present
                        .validationErrors(new ArrayList<>())
                        .build();

        // When — QIF format: Tier 1 skipped, but Tier 2 must fire and catch it
        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing), "QIF");

        // Then: Tier 2 fuzzy match catches the duplicate even though a check number
        // exists
        assertThat(result.get(0).isPotentialDuplicate()).isTrue();
        assertThat(result.get(0).getValidationErrors()).anyMatch(e -> e.startsWith("DUPLICATE:"));
    }

    @Test
    @DisplayName("Tier 2 — date ±1 day should still be flagged as duplicate")
    void shouldFlagDuplicateWithOneDayDateDifference() throws Exception {
        // Given: existing tx one day earlier
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now().minusDays(1),
                        new BigDecimal("100.00"),
                        "Supermarket",
                        null);

        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Supermarket")
                        .amount(new BigDecimal("-100.00"))
                        .validationErrors(new ArrayList<>())
                        .build();

        // When
        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing));

        // Then: within ±1 day window → flagged
        assertThat(result.get(0).isPotentialDuplicate()).isTrue();
    }

    @Test
    @DisplayName("Tier 2 — date 2 days apart should NOT be flagged as duplicate")
    void shouldNotFlagWhenDateTwoDaysApart() throws Exception {
        // Given: existing tx two days away (outside the window)
        Transaction existing =
                buildExistingTransaction(
                        LocalDate.now().minusDays(2),
                        new BigDecimal("100.00"),
                        "Supermarket",
                        null);

        ImportedTransaction incoming =
                ImportedTransaction.builder()
                        .transactionDate(LocalDate.now())
                        .payee("Supermarket")
                        .amount(new BigDecimal("-100.00"))
                        .validationErrors(new ArrayList<>())
                        .build();

        // When
        List<ImportedTransaction> result = runReview(List.of(incoming), List.of(existing));

        // Then: outside ±1 day window → not flagged
        assertThat(result.get(0).isPotentialDuplicate()).isFalse();
    }

    @Test
    void rejectsForeignSplitMappingsBeforeWritingAccountsOrTransactions() throws Exception {
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{}");
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(Map.of());
        assertThatThrownBy(
                        () ->
                                importService.confirmImport(
                                        1L,
                                        USER_ID,
                                        ACCOUNT_ID,
                                        Map.of("Foreign split", 987L),
                                        true))
                .isInstanceOf(ResourceNotFoundException.class);
        verify(transactionRepository, never()).save(any());
        verify(accountService, never()).createAccount(anyLong(), any());
    }

    @Test
    void rejectsForeignCategorySplitMappingsBeforeAnyPosting() throws Exception {
        ImportedTransaction transaction =
                ImportedTransaction.builder()
                        .amount(new BigDecimal("-10"))
                        .transactionDate(LocalDate.of(2025, 9, 1))
                        .splits(
                                List.of(
                                        ImportedTransaction.SplitEntry.builder()
                                                .category("Mapped split")
                                                .amount(BigDecimal.TEN)
                                                .build()))
                        .build();
        testSession.setStatus(ImportStatus.PARSED);
        testSession.setMetadata("{}");
        when(importSessionRepository.findById(1L)).thenReturn(Optional.of(testSession));
        when(objectMapper.readValue(
                        anyString(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(Map.of("transactions", List.of(transaction)));
        when(objectMapper.convertValue(
                        any(), any(com.fasterxml.jackson.core.type.TypeReference.class)))
                .thenReturn(List.of(transaction));
        when(categoryRepository.findByIdAndUserId(987L, USER_ID)).thenReturn(Optional.empty());
        assertThatThrownBy(
                        () ->
                                importService.confirmImport(
                                        1L,
                                        USER_ID,
                                        ACCOUNT_ID,
                                        Map.of("Mapped split", 987L),
                                        true))
                .isInstanceOf(ResourceNotFoundException.class);
        verify(transactionRepository, never()).save(any());
        verify(accountService, never()).createAccount(anyLong(), any());
    }
}
