package org.openfinance.service;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import java.math.BigDecimal;
import java.time.LocalDate;
import java.util.List;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.openfinance.config.TestDatabaseConfig;
import org.openfinance.dto.HistoricalPrice;
import org.openfinance.dto.InvestmentMovementRequest;
import org.openfinance.dto.InvestmentMovementRequest.Operation;
import org.openfinance.dto.InvestmentMovementRequest.Pricing;
import org.openfinance.dto.LoginRequest;
import org.openfinance.dto.TradeExecution;
import org.openfinance.dto.TradeExecution.Fixed;
import org.openfinance.dto.TradeExecution.Source;
import org.openfinance.dto.TradeQuote;
import org.openfinance.dto.TransactionRequest;
import org.openfinance.dto.TransactionResponse;
import org.openfinance.dto.TransferUpdateRequest;
import org.openfinance.dto.UserRegistrationRequest;
import org.openfinance.entity.Account;
import org.openfinance.entity.AccountType;
import org.openfinance.entity.Asset;
import org.openfinance.entity.AssetPriceHistory;
import org.openfinance.entity.AssetType;
import org.openfinance.entity.Transaction;
import org.openfinance.entity.TransactionType;
import org.openfinance.exception.InvalidTransactionException;
import org.openfinance.repository.AccountRepository;
import org.openfinance.repository.AssetPriceHistoryRepository;
import org.openfinance.repository.AssetRepository;
import org.openfinance.repository.TransactionRepository;
import org.openfinance.repository.UserRepository;
import org.openfinance.security.EncryptionContext;
import org.openfinance.security.EncryptionKeyCache;
import org.openfinance.util.DatabaseCleanupService;
import org.openfinance.util.MoneyPrecision;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.mock.mockito.MockBean;
import org.springframework.context.annotation.Import;
import org.springframework.test.context.ActiveProfiles;

/** Real SQLite, migrations, encrypted values, transaction boundaries and balance reconciliation. */
@SpringBootTest
@org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc
@Import(TestDatabaseConfig.class)
@ActiveProfiles("test")
class InvestmentMovementEditingIntegrationTest {
    private static final LocalDate OPENING = LocalDate.of(2025, 7, 20);
    private static final LocalDate TRANSFER_DATE = LocalDate.of(2026, 6, 24);
    @MockBean private MarketDataService marketData;
    @MockBean private ExchangeRateService exchangeRates;
    @MockBean private OperationHistoryService history;
    @Autowired private TransactionService service;
    @Autowired private InvestmentMovementService investments;
    @Autowired private AccountService accountService;
    @Autowired private AssetService assetService;
    @Autowired private AccountRepository accounts;
    @Autowired private AssetRepository assets;
    @Autowired private AssetPriceHistoryRepository prices;
    @Autowired private TransactionRepository transactions;
    @Autowired private UserRepository users;
    @Autowired private UserService userService;
    @Autowired private AuthService auth;
    @Autowired private EncryptionKeyCache keys;
    @Autowired private DatabaseCleanupService cleanup;
    @Autowired private org.springframework.test.web.servlet.MockMvc http;
    @Autowired private com.fasterxml.jackson.databind.ObjectMapper json;
    private org.openfinance.dto.LoginResponse login;
    private Long userId;
    private Account btc;
    private Account destination;
    private Asset holding;

    @BeforeEach
    void setUp() {
        cleanup.execute();
        when(exchangeRates.convert(any(), anyString(), anyString()))
                .thenAnswer(i -> i.getArgument(0));
        when(exchangeRates.convert(any(), anyString(), anyString(), any()))
                .thenAnswer(i -> i.getArgument(0));
        when(exchangeRates.getExchangeRate(anyString(), anyString(), any()))
                .thenReturn(BigDecimal.ONE);
        userService.registerUser(
                UserRegistrationRequest.builder()
                        .username("movement-editor")
                        .email("movement-editor@example.com")
                        .password("Password123!")
                        .masterPassword("Master123!")
                        .skipSeeding(true)
                        .build());
        userId = users.findByUsername("movement-editor").orElseThrow().getId();
        login =
                auth.login(
                        LoginRequest.builder()
                                .username("movement-editor")
                                .password("Password123!")
                                .masterPassword("Master123!")
                                .build());
        EncryptionContext.setKey(keys.getKeyBySessionToken(login.getEncryptionKey()).orElseThrow());
        btc = account("BTC");
        destination = account("Polymarket");
        holding =
                assets.save(
                        Asset.builder()
                                .userId(userId)
                                .accountId(btc.getId())
                                .name("Bitcoin")
                                .type(AssetType.CRYPTO)
                                .symbol("BTC-EUR")
                                .currency("EUR")
                                .purchaseDate(OPENING)
                                .quantity(BigDecimal.ZERO)
                                .purchasePrice(BigDecimal.ZERO)
                                .currentPrice(new BigDecimal("69380.22"))
                                .importSource("skrooge:unit:5")
                                .importOpeningQuantity(BigDecimal.ZERO)
                                .importOpeningCost(BigDecimal.ZERO)
                                .build());
    }

    @AfterEach
    void clearEncryption() {
        EncryptionContext.clear();
    }

    @Test
    void giftBaselineFollowsRemainingUnitsAndReversalsWithoutChangingReceiptHistory() {
        holding.setImportSource(null);
        holding.setImportOpeningQuantity(null);
        holding.setImportOpeningCost(null);
        holding.setAcquisitionType(org.openfinance.entity.AcquisitionType.GIFT);
        holding.setQuantity(new BigDecimal("10"));
        holding.setReceivedValue(new BigDecimal("100"));
        holding.setCurrentPrice(new BigDecimal("20"));
        assets.save(holding);

        TransactionResponse firstSale =
                service.createTransaction(userId, movement(Operation.SELL, "5", "100"));
        org.openfinance.dto.AssetResponse remaining =
                assetService.getAssetById(holding.getId(), userId);
        assertThat(remaining.getReceivedValue()).isEqualByComparingTo("100");
        assertThat(remaining.getTotalCost()).isEqualByComparingTo("0");
        assertThat(remaining.getPerformanceBasis()).isEqualByComparingTo("50");
        assertThat(remaining.getUnrealizedGain()).isEqualByComparingTo("50");

        TransactionRequest nextPurchase = movement(Operation.BUY, "5", "200");
        nextPurchase.setDate(OPENING.plusDays(1));
        TransactionResponse purchase = service.createTransaction(userId, nextPurchase);
        TransactionRequest nextSale = movement(Operation.SELL, "5", "100");
        nextSale.setDate(OPENING.plusDays(2));
        TransactionResponse secondSale = service.createTransaction(userId, nextSale);
        remaining = assetService.getAssetById(holding.getId(), userId);
        assertThat(remaining.getTotalCost()).isEqualByComparingTo("100");
        assertThat(remaining.getPerformanceBasis()).isEqualByComparingTo("125");
        assertThat(remaining.getUnrealizedGain()).isEqualByComparingTo("-25");

        service.deleteTransaction(secondSale.getId(), userId);
        service.deleteTransaction(purchase.getId(), userId);
        service.deleteTransaction(firstSale.getId(), userId);
        remaining = assetService.getAssetById(holding.getId(), userId);
        assertThat(remaining.getQuantity()).isEqualByComparingTo("10");
        assertThat(remaining.getReceivedValue()).isEqualByComparingTo("100");
        assertThat(remaining.getPerformanceBasis()).isEqualByComparingTo("100");
        assertThat(remaining.getUnrealizedGain()).isEqualByComparingTo("100");
    }

    @Test
    void authenticatedApiExposesQuotesAndEditsTransferUnitsWithNestedValidation() throws Exception {
        acquisition("1", "100000");
        TransactionResponse transfer = cashTransfer();
        quoteAt("100000");
        http.perform(
                        get("/api/v1/assets/{id}/investment-quote", holding.getId())
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .param("amount", "377.65")
                                .param("currency", "EUR")
                                .param("date", TRANSFER_DATE.toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quantity").value(0.0037765));
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setInvestment(
                InvestmentMovementRequest.builder()
                        .assetId(holding.getId())
                        .operation(Operation.REMOVE)
                        .pricing(Pricing.HISTORICAL)
                        .build());
        http.perform(
                        put("/api/v1/transactions/transfers/{id}", transfer.getTransferId())
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType("application/json")
                                .content(json.writeValueAsBytes(edit)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.investmentQuantity").value(-0.0037765))
                .andExpect(jsonPath("$.assetName").value("Bitcoin"))
                .andExpect(jsonPath("$.investmentCurrency").value("EUR"));
        edit.setInvestment(
                edit.getInvestment().toBuilder()
                        .pricing(Pricing.QUANTITY)
                        .quantity(new BigDecimal("0.1234567890123456789"))
                        .build());
        http.perform(
                        put("/api/v1/transactions/transfers/{id}", transfer.getTransferId())
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType("application/json")
                                .content(json.writeValueAsBytes(edit)))
                .andExpect(status().isBadRequest());
        EncryptionContext.setKey(keys.getKeyBySessionToken(login.getEncryptionKey()).orElseThrow());
        assertQuantity("0.9962235");
        assertThat(json.readValue("{}", TransactionRequest.class).isInvestmentPresent()).isFalse();
        assertThat(
                        json.readValue("{\"investment\":null}", TransactionRequest.class)
                                .isInvestmentPresent())
                .isTrue();
    }

    @Test
    void previewsInsufficientUnitsAndExplainsTheRejectedTransferWithoutChangingBalances()
            throws Exception {
        acquisition("0.00453915", "461.00078382204");
        acquisition("0.00072004", "73.128009513504");
        acquisition("0.00162876", "165.418555601376");
        TransactionResponse transfer = cashTransfer();
        quoteAt("53721.890625");

        http.perform(
                        get("/api/v1/assets/{id}/investment-quote", holding.getId())
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .param("amount", "377.65")
                                .param("currency", "EUR")
                                .param("date", TRANSFER_DATE.toString())
                                .param("transactionId", transfer.getId().toString()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.quantity").value(0.007029722811435399))
                .andExpect(jsonPath("$.availableQuantity").value(0.00688795));

        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setInvestment(
                InvestmentMovementRequest.builder()
                        .assetId(holding.getId())
                        .operation(Operation.REMOVE)
                        .pricing(Pricing.HISTORICAL)
                        .build());
        http.perform(
                        put("/api/v1/transactions/transfers/{id}", transfer.getTransferId())
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .header("Accept-Language", "en")
                                .contentType("application/json")
                                .content(json.writeValueAsBytes(edit)))
                .andExpect(status().isBadRequest())
                .andExpect(
                        jsonPath("$.message")
                                .value(
                                        org.hamcrest.Matchers.containsString(
                                                "0.007029722811435399")))
                .andExpect(
                        jsonPath("$.message")
                                .value(org.hamcrest.Matchers.containsString("0.00688795")))
                .andExpect(
                        jsonPath("$.message")
                                .value(org.hamcrest.Matchers.containsString("2026-06-24")));
        EncryptionContext.setKey(keys.getKeyBySessionToken(login.getEncryptionKey()).orElseThrow());
        assertQuantity("0.00688795");
        assertCash(btc, "-377.65");
        assertCash(destination, "377.65");
        assertThat(transactions.findById(transfer.getId()).orElseThrow().getAssetId()).isNull();
    }

    @Test
    void quoteAvailabilityReservesLaterWithdrawalsAndExcludesTheMovementBeingEdited() {
        acquisition("1", "100000");
        TransactionRequest removal = movement(Operation.REMOVE, "0.6", "60000");
        removal.setDate(TRANSFER_DATE.plusDays(1));
        TransactionResponse withdrawal = service.createTransaction(userId, removal);
        TransactionRequest laterAcquisition = movement(Operation.ADD, "5", "500000");
        laterAcquisition.setDate(TRANSFER_DATE.plusDays(2));
        service.createTransaction(userId, laterAcquisition);
        quoteAt("100000");

        assertThat(
                        investments
                                .quote(
                                        holding.getId(),
                                        userId,
                                        new BigDecimal("377.65"),
                                        "EUR",
                                        TRANSFER_DATE,
                                        null)
                                .getAvailableQuantity())
                .isEqualByComparingTo("0.4");
        assertThat(
                        investments
                                .quote(
                                        holding.getId(),
                                        userId,
                                        new BigDecimal("377.65"),
                                        "EUR",
                                        TRANSFER_DATE,
                                        withdrawal.getId())
                                .getAvailableQuantity())
                .isEqualByComparingTo("1");
        assertQuantity("5.4");
    }

    @Test
    void quoteAvailabilityUsesManualOpeningPositionsOnlyFromTheirOpeningDate() {
        holding.setImportSource(null);
        holding.setImportOpeningQuantity(null);
        holding.setImportOpeningCost(null);
        holding.setQuantity(new BigDecimal("0.5"));
        assets.save(holding);
        quoteAt("100000");
        assertThat(
                        investments
                                .quote(
                                        holding.getId(),
                                        userId,
                                        new BigDecimal("377.65"),
                                        "EUR",
                                        TRANSFER_DATE,
                                        null)
                                .getAvailableQuantity())
                .isEqualByComparingTo("0.5");
        holding.setPurchaseDate(TRANSFER_DATE.plusDays(1));
        assets.save(holding);
        assertThat(
                        investments
                                .quote(
                                        holding.getId(),
                                        userId,
                                        new BigDecimal("377.65"),
                                        "EUR",
                                        TRANSFER_DATE,
                                        null)
                                .getAvailableQuantity())
                .isZero();
        assertThat(assets.findById(holding.getId()).orElseThrow().getImportOpeningQuantity())
                .isNull();
    }

    @Test
    void historicalEstimatesRespectOriginalCurrencyAndManualOverridePersists() {
        holding.setCurrency("USD");
        assets.save(holding);
        when(exchangeRates.convert(any(), anyString(), anyString(), any()))
                .thenAnswer(
                        invocation -> {
                            BigDecimal amount = invocation.getArgument(0);
                            return "USD".equals(invocation.getArgument(2))
                                    ? amount.multiply(new BigDecimal("2"))
                                    : amount.divide(new BigDecimal("2"));
                        });
        when(marketData.getHistoricalPrices(anyString(), any(), any(), anyString()))
                .thenReturn(
                        List.of(
                                HistoricalPrice.builder()
                                        .date(OPENING)
                                        .currency("USD")
                                        .close(new BigDecimal("100"))
                                        .build()));
        TransactionRequest buy = movement(Operation.BUY, "1", "50");
        buy.setOriginalAmount(new BigDecimal("100"));
        buy.setOriginalCurrency("USD");
        buy.setConversionRate(new BigDecimal("0.5"));
        buy.setInvestment(buy.getInvestment().toBuilder().pricing(Pricing.HISTORICAL).build());
        TransactionResponse created = service.createTransaction(userId, buy);
        assertQuantity("1");
        assertCash(btc, "-50");
        assertThat(created.getInvestmentValue()).isEqualByComparingTo("100");
        clearInvocations(marketData, exchangeRates);
        buy.setNotes("Metadata only");
        service.updateTransaction(created.getId(), userId, buy);
        verifyNoInteractions(marketData, exchangeRates);
        buy.setInvestment(buy.getInvestment().toBuilder().pricing(Pricing.QUANTITY).build());
        TransactionResponse override = service.updateTransaction(created.getId(), userId, buy);
        assertThat(override.getInvestmentPriceSource()).isEqualTo("RECORDED");
        assertQuantity("1");
    }

    @Test
    void convertsCashTransferToHoldingRemovalAndPreservesSavedEstimateOnMetadataEdits() {
        acquisition("0.00688795", "699.54734893692");
        TransactionResponse transfer = cashTransfer();
        assertCash(btc, "-377.65");
        quoteAt("50000"); // Deterministic test price, not a claim about the market on that date.
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setInvestment(
                InvestmentMovementRequest.builder()
                        .assetId(holding.getId())
                        .operation(Operation.REMOVE)
                        .pricing(Pricing.HISTORICAL)
                        .build());
        // Too little BTC for this deliberately low quote: the entire transfer edit rolls back.
        assertThatThrownBy(() -> service.updateTransfer(transfer.getTransferId(), userId, edit))
                .isInstanceOf(InvalidTransactionException.class);
        assertCash(btc, "-377.65");
        assertQuantity("0.00688795");
        quoteAt("100000");
        TransactionResponse result = service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertThat(result.getInvestmentQuantity()).isEqualByComparingTo("-0.0037765");
        assertThat(result.getInvestmentPriceSource()).isEqualTo("HISTORICAL_CLOSE");
        assertThat(result.getInvestmentPriceDate()).isEqualTo(TRANSFER_DATE);
        assertThat(result.getInvestmentPrice()).isEqualByComparingTo("100000");
        assertThat(result.isInvestmentCash()).isFalse();
        assertQuantity("0.00311145");
        assertCash(btc, "0");
        assertCash(destination, "377.65");
        assertThat(accountService.getAccountById(btc.getId(), userId).getBalance())
                .isEqualByComparingTo(
                        new BigDecimal("0.00311145").multiply(new BigDecimal("69380.22")));
        clearInvocations(marketData, exchangeRates);
        edit.setNotes("Reviewed");
        service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertQuantity("0.00311145");
        verifyNoInteractions(marketData);
        assertThat(
                        investments
                                .quote(
                                        holding.getId(),
                                        userId,
                                        new BigDecimal("200"),
                                        "EUR",
                                        TRANSFER_DATE,
                                        result.getId())
                                .getPrice())
                .isEqualByComparingTo("100000");
        verifyNoInteractions(marketData);
        service.deleteTransaction(result.getId(), userId);
        assertQuantity("0.00688795");
        assertCash(btc, "0");
        assertCash(destination, "0");
    }

    @ParameterizedTest
    @ValueSource(strings = {"EUR", "USD"})
    void metadataEditPreservesIndependentReceiptAndOriginalCurrency(String destinationCurrency)
            throws Exception {
        acquisition("0.00688795", "699.54734893692");
        destination.setCurrency(destinationCurrency);
        accounts.save(destination);
        Transaction debit =
                transactions.save(
                        Transaction.builder()
                                .userId(userId)
                                .accountId(btc.getId())
                                .toAccountId(destination.getId())
                                .type(TransactionType.EXPENSE)
                                .transferId("imported-crypto-receipt")
                                .date(TRANSFER_DATE)
                                .currency("EUR")
                                .amount(new BigDecimal("377.6497915456392"))
                                .assetId(holding.getId())
                                .investmentQuantity(new BigDecimal("-0.00589432"))
                                .investmentCash(false)
                                .accountAmount(BigDecimal.ZERO)
                                .accountCurrency("EUR")
                                .build());
        boolean converted = "EUR".equals(destinationCurrency);
        BigDecimal received = new BigDecimal(converted ? "392.531046206336" : "439.36");
        Transaction credit =
                transactions.save(
                        Transaction.builder()
                                .userId(userId)
                                .accountId(destination.getId())
                                .toAccountId(btc.getId())
                                .type(TransactionType.INCOME)
                                .transferId(debit.getTransferId())
                                .date(TRANSFER_DATE)
                                .currency(destinationCurrency)
                                .amount(received)
                                .accountAmount(received)
                                .accountCurrency(destinationCurrency)
                                .originalAmount(converted ? new BigDecimal("439.36") : null)
                                .originalCurrency(converted ? "USD" : null)
                                .conversionRate(converted ? new BigDecimal("0.8934155276") : null)
                                .build());
        accountService.recalculateBalance(btc.getId(), userId);
        accountService.recalculateBalance(destination.getId(), userId);
        TransactionResponse source = service.getTransferSource(debit.getTransferId(), userId);
        assertThat(source.getTransferAmount()).isEqualByComparingTo(received);
        assertThat(source.getTransferCurrency()).isEqualTo(destinationCurrency);
        assertThat(source.getTransferOriginalCurrency()).isEqualTo(credit.getOriginalCurrency());
        if (converted) {
            http.perform(
                            get("/api/v1/transactions/transfers/{id}", debit.getTransferId())
                                    .header("Authorization", "Bearer " + login.getToken())
                                    .header("X-Encryption-Session", login.getEncryptionKey()))
                    .andExpect(status().isOk())
                    .andExpect(jsonPath("$.transferOriginalCurrency").value("USD"))
                    .andExpect(jsonPath("$.exactValues.transferAmount").value("392.531046206336"))
                    .andExpect(jsonPath("$.exactValues.transferOriginalAmount").value("439.36"))
                    .andExpect(
                            jsonPath("$.exactValues.transferConversionRate").value("0.8934155276"));
            EncryptionContext.setKey(
                    keys.getKeyBySessionToken(login.getEncryptionKey()).orElseThrow());
        }
        TransferUpdateRequest edit = transferEdit(source);
        edit.setDescription("Metadata edit");
        edit.setInvestment(
                InvestmentMovementRequest.builder()
                        .assetId(holding.getId())
                        .operation(Operation.REMOVE)
                        .pricing(Pricing.QUANTITY)
                        .quantity(new BigDecimal("0.00589432"))
                        .build());
        TransactionResponse updated = service.updateTransfer(debit.getTransferId(), userId, edit);
        Transaction savedCredit = transactions.findById(credit.getId()).orElseThrow();
        assertThat(updated.getAmount()).isEqualByComparingTo(debit.getAmount());
        assertThat(updated.getOriginalAmount()).isNull();
        assertThat(updated.getInvestmentQuantity()).isEqualByComparingTo("-0.00589432");
        assertThat(savedCredit.getAmount()).isEqualByComparingTo(received);
        assertThat(savedCredit.getOriginalAmount()).isEqualTo(credit.getOriginalAmount());
        assertThat(savedCredit.getOriginalCurrency()).isEqualTo(credit.getOriginalCurrency());
        assertThat(savedCredit.getConversionRate()).isEqualTo(credit.getConversionRate());
        assertThat(savedCredit.getDescription()).isEqualTo("Metadata edit");
        assertCash(btc, "0");
        assertCash(destination, received.toPlainString());
        assertQuantity("0.00099363");

        // An imported investment valuation is not a recorded exchange rate for selling the units.
        edit.setAmount(debit.getAmount().add(BigDecimal.ONE));
        assertThatThrownBy(() -> service.updateTransfer(debit.getTransferId(), userId, edit))
                .isInstanceOf(InvalidTransactionException.class);
        edit.setAmount(debit.getAmount());
        edit.setReceivedAmount(new BigDecimal("439.36"));
        edit.setInvestment(removeUnits("0.005"));
        if (!converted) {
            when(exchangeRates.convert(received, "USD", "EUR", TRANSFER_DATE))
                    .thenReturn(new BigDecimal("386.10"));
        }
        TransactionResponse changed = service.updateTransfer(debit.getTransferId(), userId, edit);
        assertThat(changed.getAmount())
                .isEqualByComparingTo(converted ? received : new BigDecimal("386.10"));
        assertCash(destination, received.toPlainString());
        assertCash(btc, "0");
        assertQuantity("0.00188795");
        if (converted) {
            edit.setAmount(changed.getAmount());
            edit.setReceivedAmount(new BigDecimal("440.36"));
            TransactionResponse sale = service.updateTransfer(debit.getTransferId(), userId, edit);
            assertThat(sale.getTransferOriginalAmount()).isEqualByComparingTo("440.36");
            assertThat(sale.getTransferAmount()).isEqualByComparingTo("393.424461733936");
            assertCash(destination, "393.424461733936");
            assertQuantity("0.00188795");
        }
    }

    @Test
    void editingAnImportedSettlementDateCannotRepriceTheBankCredit() {
        TransactionResponse transfer = cashTransfer();
        Transaction credit = receipt(transfer);
        credit.setAmount(new BigDecimal("392.531046206336"));
        credit.setAccountAmount(credit.getAmount());
        credit.setOriginalAmount(new BigDecimal("439.36"));
        credit.setOriginalCurrency("USD");
        credit.setConversionRate(new BigDecimal("0.8934155276"));
        transactions.save(credit);
        accountService.recalculateBalance(destination.getId(), userId);
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setReceiptDate(TRANSFER_DATE.plusDays(2));
        TransactionResponse saved = service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertThat(saved.getTransferDate()).isEqualTo(TRANSFER_DATE.plusDays(2));
        assertThat(saved.getDate()).isEqualTo(TRANSFER_DATE);
        assertThat(saved.getTransferOriginalAmount()).isEqualByComparingTo("439.36");
        assertThat(saved.getTransferAmount()).isEqualByComparingTo("392.531046206336");
        assertCash(destination, "392.531046206336");
        assertCash(btc, "-377.65");
    }

    @Test
    void editsImportedUnitsAndMovesTheirLinkWithoutDoubleCountingCash() {
        TransactionResponse purchase = acquisition("0.00688795", "699.54734893692");
        Asset other =
                assets.save(
                        Asset.builder()
                                .userId(userId)
                                .accountId(destination.getId())
                                .name("Other BTC")
                                .type(AssetType.CRYPTO)
                                .symbol("BTC-EUR")
                                .currency("EUR")
                                .purchaseDate(OPENING)
                                .quantity(BigDecimal.ONE)
                                .purchasePrice(new BigDecimal("100"))
                                .currentPrice(new BigDecimal("200"))
                                .build());
        TransactionRequest edit = movement(Operation.ADD, "0.004", "400");
        edit.setAccountId(destination.getId());
        edit.setInvestment(edit.getInvestment().toBuilder().assetId(other.getId()).build());
        service.updateTransaction(purchase.getId(), userId, edit);
        assertQuantity("0");
        assertThat(assets.findById(other.getId()).orElseThrow().getQuantity())
                .isEqualByComparingTo("1.004");
        assertCash(btc, "0");
        assertCash(destination, "0");
        service.deleteTransaction(purchase.getId(), userId);
        assertThat(assets.findById(other.getId()).orElseThrow().getQuantity())
                .isEqualByComparingTo("1");
    }

    @Test
    void rejectsEditingOrDeletingAnAcquisitionNeededByLaterRemovalAndRollsBackCash() {
        TransactionResponse purchase = acquisition("1", "100");
        TransactionRequest remove = movement(Operation.REMOVE, "0.75", "75");
        remove.setDate(TRANSFER_DATE);
        service.createTransaction(userId, remove);
        assertThatThrownBy(
                        () ->
                                service.updateTransaction(
                                        purchase.getId(),
                                        userId,
                                        movement(Operation.ADD, "0.5", "50")))
                .isInstanceOf(InvalidTransactionException.class);
        assertThatThrownBy(() -> service.deleteTransaction(purchase.getId(), userId))
                .isInstanceOf(InvalidTransactionException.class);
        assertQuantity("0.25");
        assertThat(transactions.findById(purchase.getId()).orElseThrow().getInvestmentQuantity())
                .isEqualByComparingTo("1");
        assertCash(btc, "0");
    }

    @Test
    void canReplaceAnInvestmentWithAPhysicalCostWithoutLosingTheNewLink() {
        TransactionResponse buy =
                service.createTransaction(userId, movement(Operation.BUY, "1", "100"));
        Asset vehicle =
                assets.save(
                        Asset.builder()
                                .userId(userId)
                                .name("Vehicle")
                                .type(AssetType.VEHICLE)
                                .quantity(BigDecimal.ONE)
                                .purchasePrice(new BigDecimal("200"))
                                .currentPrice(new BigDecimal("200"))
                                .currency("EUR")
                                .purchaseDate(OPENING)
                                .build());
        TransactionRequest edit = movement(Operation.BUY, "1", "50");
        edit.setInvestment(null);
        edit.setAssetId(vehicle.getId());
        edit.setMovementType(org.openfinance.entity.MovementType.CAPITAL_IMPROVEMENT);
        TransactionResponse updated = service.updateTransaction(buy.getId(), userId, edit);
        assertThat(updated.getInvestmentQuantity()).isNull();
        assertThat(updated.getAssetId()).isEqualTo(vehicle.getId());
        assertQuantity("0");
        assertCash(btc, "-50");
        assertThat(assetService.getAssetById(vehicle.getId(), userId).getTotalCost())
                .isEqualByComparingTo("250");
        TransactionRequest conflicting = movement(Operation.ADD, "1", "100");
        conflicting.setAssetId(vehicle.getId());
        assertThatThrownBy(() -> service.createTransaction(userId, conflicting))
                .isInstanceOf(InvalidTransactionException.class);
        assertQuantity("0");
    }

    @Test
    void buySellAndUnlinkUpdateCashAndCostBasis() {
        TransactionResponse buy =
                service.createTransaction(userId, movement(Operation.BUY, "2", "200"));
        assertCash(btc, "-200");
        TransactionRequest sell = movement(Operation.SELL, "0.5", "70");
        sell.setDate(TRANSFER_DATE);
        TransactionResponse sale = service.createTransaction(userId, sell);
        assertQuantity("1.5");
        assertThat(assets.findById(holding.getId()).orElseThrow().getTotalCost())
                .isEqualByComparingTo("150");
        assertCash(btc, "-130");
        sell.setInvestment(null);
        service.updateTransaction(sale.getId(), userId, sell);
        assertQuantity("2");
        assertCash(btc, "-130");
        service.deleteTransaction(buy.getId(), userId);
        assertQuantity("0");
        assertCash(btc, "70");
    }

    @Test
    void requiresExactDatedQuoteAndValidatesHoldingOwnershipAndAccount() {
        when(marketData.getHistoricalPrices(anyString(), any(), any(), anyString()))
                .thenReturn(
                        List.of(
                                HistoricalPrice.builder()
                                        .date(TRANSFER_DATE.minusDays(1))
                                        .currency("EUR")
                                        .close(new BigDecimal("100000"))
                                        .build()));
        assertThatThrownBy(
                        () ->
                                investments.quote(
                                        holding.getId(),
                                        userId,
                                        BigDecimal.TEN,
                                        "EUR",
                                        TRANSFER_DATE,
                                        null))
                .isInstanceOf(InvalidTransactionException.class)
                .hasMessageContaining("historical price");
        assertThatThrownBy(
                        () ->
                                investments.quote(
                                        holding.getId(),
                                        userId + 1,
                                        BigDecimal.TEN,
                                        "EUR",
                                        TRANSFER_DATE,
                                        null))
                .isInstanceOf(InvalidTransactionException.class);
        TransactionRequest wrongAccount = movement(Operation.ADD, "1", "100");
        wrongAccount.setAccountId(destination.getId());
        assertThatThrownBy(() -> service.createTransaction(userId, wrongAccount))
                .isInstanceOf(InvalidTransactionException.class);
        assertQuantity("0");
        assertCash(destination, "0");
    }

    @Test
    void manualHoldingOpeningPositionSurvivesRecalculationAndDeletion() {
        holding.setImportSource(null);
        holding.setImportOpeningQuantity(null);
        holding.setImportOpeningCost(null);
        holding.setQuantity(new BigDecimal("2"));
        holding.setPurchasePrice(new BigDecimal("100"));
        assets.save(holding);
        TransactionResponse removal =
                service.createTransaction(userId, movement(Operation.REMOVE, "0.25", "50"));
        accountService.recalculateBalance(btc.getId(), userId);
        assertQuantity("1.75");
        assertThatThrownBy(() -> assetService.deleteAsset(holding.getId(), userId))
                .isInstanceOf(InvalidTransactionException.class);
        service.deleteTransaction(removal.getId(), userId);
        assertQuantity("2");
    }

    @ParameterizedTest
    @ValueSource(strings = {"15.00", "20.00", "1000.00"})
    void repricesBothSidesOfAnImportedInvestmentTransfer(String amount) throws Exception {
        TransactionResponse transfer = importedUnitTransfer(AssetType.CRYPTO);
        Transaction debit = transactions.findById(transfer.getId()).orElseThrow();
        debit.setAmount(new BigDecimal("40.00001"));
        debit.setAccountAmount(debit.getAmount());
        debit.setIsReconciled(true);
        transactions.save(debit);
        accountService.recalculateBalance(btc.getId(), userId);
        prepareForeignReceipt(transfer);
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setAmount(new BigDecimal(amount));
        edit.setNotes("Corrected debit");
        BigDecimal received = edit.getAmount().multiply(new BigDecimal("655.957"));
        BigDecimal units = received.movePointLeft(7);
        http.perform(
                        put("/api/v1/transactions/transfers/{id}", transfer.getTransferId())
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType("application/json")
                                .content(json.writeValueAsBytes(edit)))
                .andExpect(status().isOk())
                .andExpect(
                        jsonPath("$.investmentReceipt.exactValues.quantity")
                                .value(units.stripTrailingZeros().toPlainString()))
                .andExpect(
                        jsonPath("$.exactValues.transferAmount")
                                .value(received.stripTrailingZeros().toPlainString()));
        EncryptionContext.setKey(keys.getKeyBySessionToken(login.getEncryptionKey()).orElseThrow());
        Transaction corrected = transactions.findById(debit.getId()).orElseThrow();
        assertThat(corrected.getBalanceAmount()).isEqualByComparingTo(amount);
        assertThat(corrected.getIsReconciled()).isTrue();
        Transaction credit = receipt(transfer);
        assertThat(credit.getAmount()).isEqualByComparingTo(received);
        assertThat(credit.getInvestmentValue()).isEqualByComparingTo(received);
        assertThat(credit.getInvestmentPrice()).isEqualByComparingTo("10000000");
        assertThat(credit.getInvestmentQuantity()).isEqualByComparingTo(units);
        assertThat(credit.getAccountAmount()).isZero();
        assertThat(credit.isInvestmentEdited()).isTrue();
        assertThat(credit.getInvestmentImportIdentity()).isNotBlank();
        assertThat(credit.getIsReconciled()).isTrue();
        assertThat(credit.getNotes()).isEqualTo("Original receipt");
        assertThat(credit.getOriginalAmount()).isEqualByComparingTo(amount);
        assertThat(credit.getOriginalCurrency()).isEqualTo("EUR");
        assertQuantity(units.toPlainString());
        assertCash(btc, "-" + amount);
        assertCash(destination, "0");
        accountService.recalculateBalance(btc.getId(), userId);
        accountService.recalculateBalance(destination.getId(), userId);
        assertCash(btc, "-" + amount);
        assertCash(destination, "0");
        assertQuantity(units.toPlainString());
        verifyNoInteractions(marketData);
    }

    private void prepareForeignReceipt(TransactionResponse transfer) {
        Transaction credit = receipt(transfer);
        credit.setCurrency("XOF");
        credit.setAccountCurrency("XOF");
        credit.setAmount(new BigDecimal("26238.29"));
        credit.setInvestmentQuantity(new BigDecimal("0.002623829"));
        credit.setInvestmentValue(null);
        credit.setIsReconciled(true);
        credit.setNotes("Original receipt");
        transactions.save(credit);
        destination = accounts.findById(destination.getId()).orElseThrow();
        destination.setCurrency("XOF");
        destination.setIsActive(false);
        accounts.save(destination);
        Asset asset = assets.findById(holding.getId()).orElseThrow();
        asset.setCurrency("XOF");
        asset.setCurrentPrice(new BigDecimal("10000000"));
        asset.setPurchasePrice(new BigDecimal("10000000"));
        asset.setQuantity(credit.getInvestmentQuantity());
        assets.save(asset);
    }

    @Test
    void correctsBothTransferDatesWithoutRebookingAnImportedPropertyReceipt() throws Exception {
        TransactionResponse transfer = importedUnitTransfer(AssetType.REAL_ESTATE);
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setDate(OPENING.minusDays(1));
        http.perform(
                        put("/api/v1/transactions/transfers/{id}", transfer.getTransferId())
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey())
                                .contentType("application/json")
                                .content(json.writeValueAsBytes(edit)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.date").value(edit.getDate().toString()));
        EncryptionContext.setKey(keys.getKeyBySessionToken(login.getEncryptionKey()).orElseThrow());
        List<Transaction> pair = transactions.findByTransferId(transfer.getTransferId());
        assertThat(pair).hasSize(2).extracting(Transaction::getDate).containsOnly(edit.getDate());
        Transaction receipt = receipt(transfer);
        assertThat(receipt.getAssetId()).isEqualTo(holding.getId());
        assertThat(receipt.getAmount()).isEqualByComparingTo("377.65");
        assertThat(receipt.getInvestmentQuantity()).isEqualByComparingTo("0.125");
        assertThat(receipt.getInvestmentValue()).isEqualByComparingTo("377.777");
        assertThat(receipt.getAccountAmount()).isZero();
        assertThat(receipt.isInvestmentCash()).isFalse();
        assertThat(receipt.isInvestmentEdited()).isFalse();
        Asset property = assets.findById(holding.getId()).orElseThrow();
        assertThat(property.getPurchaseDate()).isEqualTo(TRANSFER_DATE);
        assertThat(property.getQuantity()).isEqualByComparingTo("1");
        assertThat(property.getPurchasePrice()).isEqualByComparingTo("3000");
        for (Account account : List.of(btc, destination))
            assertThat(accounts.findById(account.getId()).orElseThrow().getOpeningDate())
                    .isEqualTo(edit.getDate());
        assertCash(btc, "-377.65");
        assertCash(destination, "0");
        verifyNoInteractions(marketData);
    }

    @ParameterizedTest
    @ValueSource(strings = {"377.65", "376.42"})
    void movingAUnitReceiptRebuildsThePositionAndCannotLeaveASaleWithoutUnits(String debit) {
        TransactionResponse transfer = importedUnitTransfer(AssetType.CRYPTO);
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setAmount(new BigDecimal(debit));
        LocalDate corrected = TRANSFER_DATE.plusDays(1);
        edit.setDate(corrected);
        service.updateTransfer(transfer.getTransferId(), userId, edit);
        Asset updated = assets.findById(holding.getId()).orElseThrow();
        assertThat(updated.getPurchaseDate()).isEqualTo(corrected);
        BigDecimal ratio =
                new BigDecimal(debit)
                        .divide(new BigDecimal("377.65"), MoneyPrecision.CALCULATION_CONTEXT);
        BigDecimal units = MoneyPrecision.calculated(ratio.multiply(new BigDecimal("0.125")));
        assertThat(updated.getQuantity()).isEqualByComparingTo(units);
        assertThat(receipt(transfer).getInvestmentValue())
                .isEqualByComparingTo(
                        MoneyPrecision.calculated(ratio.multiply(new BigDecimal("377.777"))));
        assertThat(receipt(transfer).getAmount()).isEqualByComparingTo(debit);
        assertCash(btc, "-" + debit);

        TransactionRequest sale = movement(Operation.SELL, "0.1", "310");
        sale.setAccountId(destination.getId());
        sale.setDate(corrected.plusDays(1));
        service.createTransaction(userId, sale);
        edit.setDate(corrected.plusDays(2));
        if (!debit.equals("377.65")) edit.setAmount(new BigDecimal("390"));
        assertThatThrownBy(() -> service.updateTransfer(transfer.getTransferId(), userId, edit))
                .isInstanceOf(InvalidTransactionException.class)
                .hasMessageContaining("Cannot remove");
        assertThat(transactions.findByTransferId(transfer.getTransferId()))
                .extracting(Transaction::getDate)
                .containsOnly(corrected);
        edit.setDate(corrected);
        edit.setAmount(new BigDecimal("20"));
        assertThatThrownBy(() -> service.updateTransfer(transfer.getTransferId(), userId, edit))
                .isInstanceOf(InvalidTransactionException.class)
                .hasMessageContaining("Cannot remove");
        assertThat(receipt(transfer).getAmount()).isEqualByComparingTo(debit);
        assertThat(receipt(transfer).getInvestmentQuantity()).isEqualByComparingTo(units);
        assertQuantity(units.subtract(new BigDecimal("0.1")).toPlainString());
        assertCash(btc, "-" + debit);
        assertCash(destination, "310");
    }

    @Test
    void receiptCannotMoveBeforeAnExistingOpeningPosition() {
        TransactionResponse transfer = importedUnitTransfer(AssetType.CRYPTO);
        Asset asset = assets.findById(holding.getId()).orElseThrow();
        asset.setImportOpeningQuantity(BigDecimal.ONE);
        asset.setImportOpeningCost(new BigDecimal("100"));
        assets.save(asset);
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setDate(TRANSFER_DATE.minusDays(1));
        assertThatThrownBy(() -> service.updateTransfer(transfer.getTransferId(), userId, edit))
                .isInstanceOf(InvalidTransactionException.class)
                .hasMessageContaining("opening position");
        assertThat(transactions.findByTransferId(transfer.getTransferId()))
                .extracting(Transaction::getDate)
                .containsOnly(TRANSFER_DATE);
    }

    @Test
    void sameCurrencyPurchaseUsesActualCashAndLeavesTheMarketPriceAlone() {
        TransactionResponse transfer = importedUnitTransfer(AssetType.CRYPTO);
        Transaction receipt = receipt(transfer);
        receipt.setInvestmentQuantity(new BigDecimal("100.6"));
        receipt.setInvestmentValue(null);
        receipt.setAmount(new BigDecimal("512.78"));
        transactions.save(receipt);
        Asset old = assets.findById(holding.getId()).orElseThrow();
        old.setQuantity(receipt.getInvestmentQuantity());
        old.setPurchasePrice(new BigDecimal("5.1"));
        assets.save(old);
        assertThat(assetService.getAssetById(holding.getId(), userId).getTotalCost())
                .isEqualByComparingTo("377.65");
        assertThat(assets.findById(holding.getId()).orElseThrow().getPurchasePrice())
                .isEqualByComparingTo("5.1");
        accountService.recalculateBalance(destination.getId(), userId);
        assertThat(receipt(transfer).getInvestmentValue()).isNull();
        assertThat(receipt(transfer).getAmount()).isEqualByComparingTo("512.78");
        assertThat(
                        assets.findById(holding.getId())
                                .orElseThrow()
                                .getTotalCost()
                                .setScale(2, java.math.RoundingMode.HALF_UP))
                .isEqualByComparingTo("377.65");
        TransactionResponse original = service.getTransferSource(transfer.getTransferId(), userId);
        assertThat(original.getInvestmentReceipt().exchangeRate()).isEqualByComparingTo("1");
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setAmount(new BigDecimal("755.30"));
        service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertThat(receipt(transfer).getInvestmentQuantity()).isEqualByComparingTo("201.2");
        assertThat(receipt(transfer).getInvestmentValue()).isEqualByComparingTo("755.30");
        assertThat(receipt(transfer).getAmount()).isEqualByComparingTo("755.30");
        assertCash(destination, "0");
        assertCash(btc, "-755.30");
        assertThat(assets.findById(holding.getId()).orElseThrow().getCurrentPrice())
                .isEqualByComparingTo("69380.22");
    }

    private TransactionResponse holdingTransfer() {
        acquisition("2", "600");
        TransactionResponse transfer = cashTransfer();
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setInvestment(removeUnits("1"));
        return service.updateTransfer(transfer.getTransferId(), userId, edit);
    }

    private InvestmentMovementRequest removeUnits(String quantity) {
        return InvestmentMovementRequest.builder()
                .assetId(holding.getId())
                .operation(Operation.REMOVE)
                .quantity(new BigDecimal(quantity))
                .build();
    }

    @Test
    void correctingJustTheProceedsLinksUnitsAtTheOriginalHistoricalRate() {
        acquisition("1", "100000");
        TransactionResponse transfer = cashTransfer();
        quoteAt("100000");
        TransferUpdateRequest original = transferEdit(transfer);
        original.setInvestment(
                InvestmentMovementRequest.builder()
                        .assetId(holding.getId())
                        .operation(Operation.REMOVE)
                        .pricing(Pricing.HISTORICAL)
                        .build());
        String id = transfer.getTransferId();
        TransactionResponse sale = service.updateTransfer(id, userId, original);
        assertThat(sale.getInvestmentQuantity()).isEqualByComparingTo("-0.0037765");
        clearInvocations(marketData);

        TransferUpdateRequest edit = transferEdit(sale);
        edit.setReceiptDate(TRANSFER_DATE.plusDays(1));
        TransactionResponse delayed = service.updateTransfer(id, userId, edit);
        assertThat(delayed.getTransferDate()).isEqualTo(TRANSFER_DATE.plusDays(1));
        assertThat(delayed.getInvestmentPriceSource()).isEqualTo("HISTORICAL_CLOSE");
        assertThat(delayed.getInvestmentQuantity())
                .isEqualByComparingTo(sale.getInvestmentQuantity());
        edit.setReceivedAmount(new BigDecimal("378.65"));
        TransactionResponse corrected = service.updateTransfer(id, userId, edit);
        assertThat(corrected.getInvestmentQuantity()).isEqualByComparingTo("-0.0037865");
        assertThat(corrected.getInvestmentValue()).isEqualByComparingTo("378.65");
        assertThat(corrected.getInvestmentPriceSource()).isEqualTo("HISTORICAL_CLOSE");
        assertCash(destination, "378.65");
        assertCash(btc, "0");
        TransferUpdateRequest ambiguous = transferEdit(corrected);
        ambiguous.setReceivedAmount(new BigDecimal("379.65"));
        ambiguous.setInvestment(original.getInvestment());
        assertThatThrownBy(() -> service.updateTransfer(id, userId, ambiguous))
                .isInstanceOf(InvalidTransactionException.class);
        assertCash(destination, "378.65");
        assertQuantity("0.9962135");
        verifyNoInteractions(marketData);
    }

    @Test
    void explicitForeignFillsCanCorrectThePriceWithoutChangingTheOtherSide() {
        TransactionResponse transfer = holdingTransfer();
        destination = accounts.findById(destination.getId()).orElseThrow();
        destination.setCurrency("USD");
        accounts.save(destination);
        Transaction credit = receipt(transfer);
        credit.setCurrency("USD");
        credit.setAccountCurrency("USD");
        credit.setAmount(new BigDecimal("439.36"));
        credit.setAccountAmount(credit.getAmount());
        transactions.save(credit);
        accountService.recalculateBalance(destination.getId(), userId);
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setInvestment(removeUnits("1"));
        edit.setAmount(new BigDecimal("378.65"));
        assertThatThrownBy(() -> service.updateTransfer(transfer.getTransferId(), userId, edit))
                .isInstanceOf(InvalidTransactionException.class);
        edit.setAmount(transfer.getAmount());
        edit.setReceivedAmount(new BigDecimal("450"));
        when(exchangeRates.convert(new BigDecimal("450"), "USD", "EUR", TRANSFER_DATE))
                .thenReturn(new BigDecimal("396"));
        TransactionResponse updated =
                service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertThat(updated.getInvestmentPrice()).isEqualByComparingTo("396");
        assertThat(updated.getTransferAmount()).isEqualByComparingTo("450");
        assertCash(destination, "450");
        assertCash(btc, "0");
        assertQuantity("1");
        edit.setAmount(updated.getAmount());
        edit.setInvestment(removeUnits("0.5"));
        assertThat(
                        service.updateTransfer(transfer.getTransferId(), userId, edit)
                                .getInvestmentPrice())
                .isEqualByComparingTo("792");
        assertQuantity("1.5");
        assertCash(destination, "450");
        assertCash(btc, "0");
    }

    @Test
    void aSwapEditsBothHoldingsTogetherOrNeither() {
        TransactionResponse transfer = holdingTransfer();
        Asset second =
                assets.save(
                        Asset.builder()
                                .userId(userId)
                                .accountId(destination.getId())
                                .name("Second coin")
                                .type(AssetType.CRYPTO)
                                .currency("EUR")
                                .purchaseDate(TRANSFER_DATE)
                                .quantity(new BigDecimal("4"))
                                .purchasePrice(new BigDecimal("94.4125"))
                                .currentPrice(new BigDecimal("110"))
                                .importSource("skrooge:unit:8")
                                .importOpeningQuantity(BigDecimal.ZERO)
                                .importOpeningCost(BigDecimal.ZERO)
                                .build());
        Transaction credit = receipt(transfer);
        credit.setAssetId(second.getId());
        credit.setInvestmentQuantity(new BigDecimal("4"));
        credit.setAmount(new BigDecimal("382.44"));
        credit.setAccountAmount(BigDecimal.ZERO);
        transactions.save(credit);
        accountService.recalculateBalance(destination.getId(), userId);
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setInvestment(null);
        assertThatThrownBy(() -> service.updateTransfer(transfer.getTransferId(), userId, edit))
                .isInstanceOf(InvalidTransactionException.class);
        edit.setInvestment(removeUnits("0.5"));
        TransactionResponse linked = service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertThat(linked.getTransferInvestmentQuantity()).isEqualByComparingTo("2");
        assertQuantity("1.5");
        assertCash(btc, "0");
        assertCash(destination, "0");
        edit.setReceivedQuantity(new BigDecimal("3.7"));
        service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertThat(receipt(transfer).getInvestmentValue())
                .isEqualByComparingTo(transfer.getAmount());
        edit.setAmount(new BigDecimal("225.10"));
        TransactionResponse updated =
                service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertThat(updated.getTransferInvestmentQuantity()).isEqualByComparingTo("3.7");
        assertThat(updated.getInvestmentPrice()).isEqualByComparingTo("450.2");
        assertThat(assets.findById(second.getId()).orElseThrow().getQuantity())
                .isEqualByComparingTo("3.7");
        assertThat(receipt(transfer).getInvestmentValue()).isEqualByComparingTo("225.1");
        assertQuantity("1.5");
        edit.setInvestment(removeUnits("3"));
        edit.setReceivedQuantity(new BigDecimal("22.2"));
        assertThatThrownBy(() -> service.updateTransfer(transfer.getTransferId(), userId, edit))
                .isInstanceOf(InvalidTransactionException.class);
        assertQuantity("1.5");
        assertThat(assets.findById(second.getId()).orElseThrow().getQuantity())
                .isEqualByComparingTo("3.7");
        assertCash(btc, "0");
        assertCash(destination, "0");
    }

    @Test
    void quoteComparesTheActualCreditAgainstOnlyTheExecutionDaysPriceAndFx() throws Exception {
        TransactionResponse transfer = holdingTransfer();
        Transaction debit = transactions.findById(transfer.getId()).orElseThrow();
        debit.setInvestmentPrice(null);
        debit.setInvestmentPriceSource(null);
        debit.setInvestmentPriceDate(null);
        debit.setInvestmentValue(null);
        debit.setInvestmentQuantity(new BigDecimal("-0.00589432"));
        transactions.save(debit);
        Transaction receipt = receipt(transfer);
        receipt.setOriginalCurrency("USD");
        receipt.setOriginalAmount(new BigDecimal("439.36"));
        receipt.setConversionRate(new BigDecimal("0.8934155276"));
        receipt.setAmount(new BigDecimal("392.531046206336"));
        receipt.setAccountAmount(receipt.getAmount());
        transactions.save(receipt);
        accountService.recalculateBalance(btc.getId(), userId);
        accountService.recalculateBalance(destination.getId(), userId);
        String id = transfer.getTransferId();
        addQuote(TRANSFER_DATE.minusDays(1), "100000");
        assertThat(service.tradeQuote(id, userId, null, null).orElseThrow().historicalRate())
                .isNull();
        addQuote(TRANSFER_DATE, "53721.890625");
        assertThat(service.tradeQuote(id, userId, null, null).orElseThrow().historicalRate())
                .isNull();
        when(exchangeRates.storedRateOn("EUR", "USD", TRANSFER_DATE))
                .thenReturn(java.util.Optional.of(new BigDecimal("1.1379542350769043")));
        TradeQuote quote = service.tradeQuote(id, userId, null, null).orElseThrow();
        assertThat(quote.discrepancy()).isTrue();
        assertThat(quote.source()).isEqualTo(Source.HISTORICAL);
        assertThat(quote.recordedSource()).isEqualTo(Source.RECORDED);
        assertThat(quote.rate()).isEqualByComparingTo("61133.0529530569912681921875");
        assertThat(quote.recordedRate().setScale(2, java.math.RoundingMode.HALF_UP))
                .isEqualByComparingTo("74539.56");
        assertThatThrownBy(() -> service.tradeQuote(id, userId + 1, null, null))
                .isInstanceOf(org.openfinance.exception.TransactionNotFoundException.class);
        http.perform(
                        get("/api/v1/transactions/transfers/{id}/pricing", id)
                                .param("date", TRANSFER_DATE.toString())
                                .header("Authorization", "Bearer " + login.getToken())
                                .header("X-Encryption-Session", login.getEncryptionKey()))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.source").value("HISTORICAL"))
                .andExpect(jsonPath("$.exactValues.rate").value(quote.rate().toPlainString()));
        EncryptionContext.setKey(keys.getKeyBySessionToken(login.getEncryptionKey()).orElseThrow());
        assertCash(destination, "392.531046206336");
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setNotes("Review only");
        service.updateTransfer(id, userId, edit);
        assertThat(receipt(transfer).getOriginalAmount()).isEqualByComparingTo("439.36");
        assertThat(transactions.findById(debit.getId()).orElseThrow().getTransferUnitRate())
                .isNull();

        edit.setInvestment(removeUnits("0.00589432"));
        edit.setExecution(
                new TradeExecution(Source.HISTORICAL, Fixed.SENT, quote.rate(), BigDecimal.ZERO));
        edit.setReceivedAmount(new BigDecimal("360.35"));
        assertThatThrownBy(() -> service.updateTransfer(id, userId, edit))
                .isInstanceOf(InvalidTransactionException.class);
        assertCash(destination, "392.531046206336");
        edit.setReceivedAmount(new BigDecimal("360.34"));
        service.updateTransfer(id, userId, edit);
        assertThat(receipt(transfer).getOriginalAmount()).isEqualByComparingTo("360.34");
        assertCash(
                destination,
                new BigDecimal("360.34").multiply(receipt.getConversionRate()).toPlainString());
        assertQuantity("1.99410568");
        verifyNoInteractions(marketData);
    }

    private void addQuote(LocalDate day, String value) {
        prices.save(
                AssetPriceHistory.builder()
                        .assetId(holding.getId())
                        .userId(userId)
                        .currency("EUR")
                        .priceDate(day)
                        .price(new BigDecimal(value))
                        .source("MARKET")
                        .build());
    }

    @Test
    void aVerifiedExecutionWinsOverAClosingPriceAndFeesStayFixedAcrossLinkedEdits() {
        TransactionResponse transfer = holdingTransfer();
        String id = transfer.getTransferId();
        addQuote(TRANSFER_DATE, "500");
        TradeQuote first = service.tradeQuote(id, userId, null, null).orElseThrow();
        assertThat(first.discrepancy()).isTrue();
        assertThat(first.source()).isEqualTo(Source.RECORDED);
        assertThat(first.rate()).isEqualByComparingTo("377.65");
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setInvestment(removeUnits("1.5"));
        edit.setReceivedAmount(new BigDecimal("598"));
        edit.setExecution(
                new TradeExecution(
                        Source.MANUAL, Fixed.SENT, new BigDecimal("400"), new BigDecimal("2")));
        TransactionResponse result = service.updateTransfer(id, userId, edit);
        TradeQuote adjusted = service.tradeQuote(id, userId, null, null).orElseThrow();
        assertThat(adjusted.source()).isEqualTo(Source.MANUAL);
        assertThat(adjusted.rate()).isEqualByComparingTo("400");
        assertThat(result.getInvestmentPrice()).isEqualByComparingTo("400");
        assertThat(result.getInvestmentValue()).isEqualByComparingTo("598");
        assertThat(adjusted.fee()).isEqualByComparingTo("2");
        assertThat(adjusted.discrepancy()).isTrue();
        assertCash(destination, "598");
        assertQuantity("0.5");
        TransferUpdateRequest next = transferEdit(result);
        next.setReceivedAmount(new BigDecimal("198"));
        TransactionResponse second = service.updateTransfer(id, userId, next);
        assertThat(second.getInvestmentQuantity()).isEqualByComparingTo("-0.5");
        assertCash(destination, "198");
        assertQuantity("1.5");
        TransferUpdateRequest units = transferEdit(second);
        units.setInvestment(removeUnits("1.25"));
        TransactionResponse finalSale = service.updateTransfer(id, userId, units);
        assertThat(finalSale.getTransferAmount()).isEqualByComparingTo("498");
        assertCash(destination, "498");
        assertQuantity("0.75");
        accountService.recalculateBalance(destination.getId(), userId);
        assertCash(destination, "498");
        assertCash(btc, "0");
    }

    @Test
    void theLegacySameCurrencyAmountAlsoUpdatesTheUnitsAndHonorsOnlyTheSubmittedCash() {
        TransactionResponse transfer = holdingTransfer();
        String id = transfer.getTransferId();
        TransferUpdateRequest legacy = transferEdit(transfer);
        legacy.setAmount(new BigDecimal("755.30"));
        TransactionResponse changed = service.updateTransfer(id, userId, legacy);
        assertThat(changed.getInvestmentQuantity()).isEqualByComparingTo("-2");
        assertCash(destination, "755.30");
        assertQuantity("0");
        legacy.setAmount(new BigDecimal("755.31"));
        assertThatThrownBy(() -> service.updateTransfer(id, userId, legacy))
                .isInstanceOf(InvalidTransactionException.class);
        assertCash(destination, "755.30");
        assertQuantity("0");
    }

    @Test
    void datesAndDescriptionsDoNotRepriceAnImportedSale() {
        TransactionResponse transfer = holdingTransfer();
        Transaction receipt = receipt(transfer);
        receipt.setAmount(new BigDecimal("386.75"));
        receipt.setAccountAmount(receipt.getAmount());
        transactions.save(receipt);
        accountService.recalculateBalance(destination.getId(), userId);
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setDate(TRANSFER_DATE.plusDays(2));
        edit.setReceiptDate(TRANSFER_DATE.plusDays(3));
        edit.setReceivedAmount(receipt.getAmount());
        edit.setInvestment(removeUnits("1"));
        edit.setDescription("Reconciled");
        TransactionResponse updated =
                service.updateTransfer(transfer.getTransferId(), userId, edit);
        assertThat(updated.getDate()).isEqualTo(edit.getDate());
        assertThat(updated.getTransferDate()).isEqualTo(edit.getReceiptDate());
        assertThat(updated.getInvestmentQuantity()).isEqualByComparingTo("-1");
        assertThat(updated.getInvestmentPriceDate()).isEqualTo(TRANSFER_DATE);
        assertThat(updated.getAmount()).isEqualByComparingTo("377.65");
        assertCash(destination, "386.75");
        assertCash(btc, "0");
        assertQuantity("1");
    }

    @Test
    void purchasePriceAndFeeDetermineUnitsWithoutAnExtraCashPosting() {
        TransactionResponse transfer = importedUnitTransfer(AssetType.CRYPTO);
        Transaction credit = receipt(transfer);
        credit.setInvestmentValue(null);
        transactions.save(credit);
        String id = transfer.getTransferId();
        TransferUpdateRequest edit = transferEdit(transfer);
        edit.setAmount(new BigDecimal("100"));
        edit.setReceivedQuantity(new BigDecimal("9"));
        edit.setExecution(
                new TradeExecution(Source.MANUAL, Fixed.RECEIVED, BigDecimal.TEN, BigDecimal.TEN));
        TransactionResponse result = service.updateTransfer(id, userId, edit);
        assertQuantity("9");
        assertCash(btc, "-100");
        assertCash(destination, "0");
        assertThat(receipt(transfer).getInvestmentPrice()).isEqualByComparingTo("10");
        assertThat(receipt(transfer).getInvestmentValue()).isEqualByComparingTo("100");
        TradeQuote quote = service.tradeQuote(id, userId, null, null).orElseThrow();
        assertThat(quote.fee()).isEqualByComparingTo("10");
        assertThat(quote.rate()).isEqualByComparingTo("10");
        TransferUpdateRequest more = transferEdit(result);
        more.setAmount(new BigDecimal("120"));
        service.updateTransfer(id, userId, more);
        assertQuantity("11");
        assertCash(btc, "-120");
        assertCash(destination, "0");
        more.setAmount(new BigDecimal("9"));
        assertThatThrownBy(() -> service.updateTransfer(id, userId, more))
                .isInstanceOf(InvalidTransactionException.class);
        // A tiny purchase that rounds to just the fee would credit units for no consideration.
        edit.setAmount(BigDecimal.TEN);
        edit.setReceivedQuantity(new BigDecimal("0.0001"));
        assertThatThrownBy(() -> service.updateTransfer(id, userId, edit))
                .isInstanceOf(InvalidTransactionException.class);
        assertCash(btc, "-120");
        assertQuantity("11");
        assertThat(assets.findById(holding.getId()).orElseThrow().getCurrentPrice())
                .isEqualByComparingTo("69380.22");
    }

    private TransactionResponse importedUnitTransfer(AssetType type) {
        TransactionResponse transfer = cashTransfer();
        holding.setAccountId(destination.getId());
        holding.setType(type);
        holding.setPurchaseDate(TRANSFER_DATE);
        holding.setPurchasePrice(new BigDecimal("3000"));
        holding.setQuantity(BigDecimal.ONE);
        assets.save(holding);
        Transaction receipt = receipt(transfer);
        receipt.setAssetId(holding.getId());
        receipt.setInvestmentQuantity(new BigDecimal("0.125"));
        receipt.setInvestmentValue(new BigDecimal("377.777"));
        receipt.setAccountAmount(BigDecimal.ZERO);
        transactions.save(receipt);
        accountService.recalculateBalance(destination.getId(), userId);
        return transfer;
    }

    private Transaction receipt(TransactionResponse transfer) {
        return transactions.findByTransferId(transfer.getTransferId()).stream()
                .filter(tx -> tx.getType() == TransactionType.INCOME)
                .findFirst()
                .orElseThrow();
    }

    private Account account(String name) {
        return accounts.save(
                Account.builder()
                        .userId(userId)
                        .name(name)
                        .type(AccountType.INVESTMENT)
                        .currency("EUR")
                        .openingDate(OPENING)
                        .balance(BigDecimal.ZERO)
                        .openingBalance(BigDecimal.ZERO)
                        .build());
    }

    private TransactionResponse acquisition(String quantity, String amount) {
        // Seed the shape of an imported holdings-only movement, without an edit marker or price
        // snapshot.
        Transaction tx =
                transactions.save(
                        Transaction.builder()
                                .userId(userId)
                                .accountId(btc.getId())
                                .assetId(holding.getId())
                                .type(TransactionType.INCOME)
                                .date(OPENING)
                                .amount(new BigDecimal(amount))
                                .currency("EUR")
                                .investmentQuantity(new BigDecimal(quantity))
                                .investmentCash(false)
                                .accountAmount(BigDecimal.ZERO)
                                .accountCurrency("EUR")
                                .build());
        accountService.recalculateBalance(btc.getId(), userId);
        return service.getTransactionById(tx.getId(), userId);
    }

    private TransactionRequest movement(Operation operation, String quantity, String amount) {
        return TransactionRequest.builder()
                .accountId(btc.getId())
                .type(
                        operation == Operation.ADD || operation == Operation.SELL
                                ? TransactionType.INCOME
                                : TransactionType.EXPENSE)
                .date(OPENING)
                .currency("EUR")
                .amount(new BigDecimal(amount))
                .description("Investment movement")
                .investment(
                        InvestmentMovementRequest.builder()
                                .assetId(holding.getId())
                                .operation(operation)
                                .quantity(new BigDecimal(quantity))
                                .build())
                .build();
    }

    private TransactionResponse cashTransfer() {
        return service.createTransfer(
                userId,
                TransactionRequest.builder()
                        .accountId(btc.getId())
                        .toAccountId(destination.getId())
                        .type(TransactionType.TRANSFER)
                        .date(TRANSFER_DATE)
                        .currency("EUR")
                        .amount(new BigDecimal("377.65"))
                        .description("CREDIT POLYMARKET")
                        .build());
    }

    private TransferUpdateRequest transferEdit(TransactionResponse tx) {
        return TransferUpdateRequest.builder()
                .fromAccountId(btc.getId())
                .toAccountId(destination.getId())
                .amount(tx.getAmount())
                .currency(tx.getCurrency())
                .date(tx.getDate())
                .description(tx.getDescription())
                .build();
    }

    private void quoteAt(String price) {
        when(marketData.getHistoricalPrices(anyString(), any(), any(), anyString()))
                .thenReturn(
                        List.of(
                                HistoricalPrice.builder()
                                        .symbol("BTC-EUR")
                                        .date(TRANSFER_DATE)
                                        .currency("EUR")
                                        .close(new BigDecimal(price))
                                        .build()));
    }

    private void assertQuantity(String expected) {
        assertThat(assets.findById(holding.getId()).orElseThrow().getQuantity())
                .isEqualByComparingTo(expected);
    }

    private void assertCash(Account account, String expected) {
        assertThat(accounts.findById(account.getId()).orElseThrow().getBalance())
                .isEqualByComparingTo(expected);
    }
}
